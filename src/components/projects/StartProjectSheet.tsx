import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  ImagePlus, X, Check, ChevronsUpDown, Briefcase, FileText,
  MapPin, DollarSign, MessageSquare,
  type LucideIcon,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useProjectRequests, type ProjectRequest, type ProjectRequestInput } from "@/hooks/useProjectRequests";
import { useProjectCategories } from "@/hooks/useProjectCategories";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultCategoryId?: string | null;
}

const SectionHeader = ({
  step, title, subtitle, icon: Icon,
}: {
  step: number; title: string; subtitle?: string;
  icon: LucideIcon;
}) => (
  <div className="flex items-start gap-3 pt-2">
    <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-primary/10 text-primary shrink-0">
      <Icon size={16} />
    </span>
    <div className="flex-1 min-w-0">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-primary">
          Étape {step}
        </span>
      </div>
      <h3 className="font-heading text-sm font-bold text-foreground leading-tight">{title}</h3>
      {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
    </div>
  </div>
);

type PublicationAttempt = {
  id: string;
  viewer: string;
  input: ProjectRequestInput;
  photos: File[];
};

function matchesPublication(row: ProjectRequest | null, attempt: PublicationAttempt) {
  return row && row.id === attempt.id && row.user_id === attempt.viewer && row.status === "open"
    && Object.entries(attempt.input).every(([key, expected]) => row[key as keyof ProjectRequest] === expected);
}

const ProjectComposer = ({ open, onOpenChange, defaultCategoryId }: Props) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { categories } = useProjectCategories();
  const { createRequest, readCreatedRequest } = useProjectRequests();

  const [categoryId, setCategoryId] = useState<string | undefined>(defaultCategoryId ?? undefined);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [city, setCity] = useState("");
  const [region, setRegion] = useState("QC");
  const [postalCode, setPostalCode] = useState("");
  const [budgetMin, setBudgetMin] = useState("");
  const [budgetMax, setBudgetMax] = useState("");
  const [urgency, setUrgency] = useState("flexible");
  const [contact, setContact] = useState("in_app");
  const [submitting, setSubmitting] = useState(false);
  const [attempt, setAttempt] = useState<PublicationAttempt | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [publicationAlert, setPublicationAlert] = useState("");
  const inFlight = useRef(false);
  const publicationId = useRef<string | null>(null);
  const mounted = useRef(false);
  const [files, setFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (open && !publicationId.current) setCategoryId(defaultCategoryId ?? undefined);
  }, [open, defaultCategoryId]);

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === categoryId),
    [categories, categoryId],
  );

  // Smart suggestions: filter categories based on title/description
  const smartSuggestions = useMemo(() => {
    const q = (title + " " + description).toLowerCase().trim();
    if (q.length < 3) return [];
    return categories
      .filter((c) => c.name.toLowerCase().includes(q.split(/\s+/)[0]))
      .slice(0, 4);
  }, [categories, title, description]);

  const reset = () => {
    setTitle(""); setDescription(""); setCity(""); setPostalCode("");
    setBudgetMin(""); setBudgetMax(""); setUrgency("flexible"); setContact("in_app");
    setCategoryId(defaultCategoryId ?? undefined);
    setFiles([]);
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list?.length) return;
    setFiles(prev => [...prev, ...Array.from(list)].slice(0, 5));
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeFile = (idx: number) => {
    setFiles(prev => prev.filter((_, i) => i !== idx));
  };

  const uploadMedia = async ({ id, photos }: PublicationAttempt) => {
    let failed = 0;
    for (const [index, file] of photos.entries()) {
      if (!mounted.current) break;
      try {
        const ext = file.name.split(".").pop() || "jpg";
        const path = `project-requests/${id}/${index}.${ext}`;
        const { error } = await supabase.storage.from("photos").upload(path, file);
        if (!mounted.current) break;
        if (error) { failed++; continue; }
        const { data: media } = supabase.storage.from("photos").getPublicUrl(path);
        const { data: receipt, error: linkError } = await supabase.from("project_request_media").insert({
          project_request_id: id,
          url: media.publicUrl,
          media_type: "photo",
        }).select("id,project_request_id,url").single();
        if (linkError || !receipt?.id || receipt.project_request_id !== id || receipt.url !== media.publicUrl) failed++;
      } catch {
        failed++;
      }
    }
    return failed;
  };

  async function resolvePublication(submitted: PublicationAttempt, mode: "send" | "read") {
    if (inFlight.current || user?.id !== submitted.viewer) return;
    inFlight.current = true;
    setSubmitting(true);
    setCanRetry(false);
    setPublicationAlert("");
    try {
      const { data, error } = mode === "send"
        ? await createRequest(submitted.input, submitted.id)
        : await readCreatedRequest(submitted.id);
      if (!mounted.current) return;
      if (error || !matchesPublication(data, submitted)) {
        if (mode === "read" && !error && data === null) {
          setCanRetry(true);
          setPublicationAlert("Ce projet n’a pas été trouvé. Vous pouvez réessayer avec le même identifiant.");
        } else {
          setPublicationAlert("Publication non confirmée. Vérifiez son statut avant de réessayer.");
        }
        return;
      }
      const photosFailed = await uploadMedia(submitted);
      if (!mounted.current) return;
      toast({
        title: "Projet publié",
        description: photosFailed === 1 ? "Une photo n’a pas pu être ajoutée."
          : photosFailed > 1 ? `${photosFailed} photos n’ont pas pu être ajoutées.`
          : "Les pros pourront vous envoyer des devis.",
      });
      publicationId.current = null;
      setAttempt(null);
      reset();
      onOpenChange(false);
      navigate(`/projects/${submitted.id}`);
    } catch {
      if (mounted.current) setPublicationAlert("Publication non confirmée. Vérifiez son statut avant de réessayer.");
    } finally {
      inFlight.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }

  const handleSubmit = () => {
    if (!user || attempt || inFlight.current) return;
    if (!categoryId) {
      toast({ title: "Catégorie requise", description: "Choisissez une catégorie de service.", variant: "destructive" });
      return;
    }
    if (!title.trim()) {
      toast({ title: "Titre requis", description: "Donnez un titre à votre projet.", variant: "destructive" });
      return;
    }
    if (!city.trim() && !postalCode.trim()) {
      toast({ title: "Localisation requise", description: "Indiquez une ville ou un code postal.", variant: "destructive" });
      return;
    }
    const id = publicationId.current ?? crypto.randomUUID();
    publicationId.current = id;
    const submitted: PublicationAttempt = {
      id,
      viewer: user.id,
      photos: [...files],
      input: {
        category_id: categoryId,
        title: title.trim(),
        description: description.trim() || null,
        city: city.trim() || null,
        region: region.trim() || null,
        postal_code: postalCode.trim() || null,
        budget_min: budgetMin ? Number(budgetMin) : null,
        budget_max: budgetMax ? Number(budgetMax) : null,
        urgency,
        preferred_contact_method: contact,
      },
    };
    setAttempt(submitted);
    void resolvePublication(submitted, "send");
  };

  // Progress count (5 sections)
  const completed =
    Number(!!categoryId) +
    Number(!!title.trim()) +
    Number(!!(city.trim() || postalCode.trim())) +
    Number(!!(budgetMin || budgetMax)) +
    Number(!!contact);

  return (
    <Sheet open={open} onOpenChange={next => { if (next || !inFlight.current) onOpenChange(next); }}>
      <SheetContent side="bottom" className="h-[92vh] overflow-y-auto">
        <SheetHeader className="text-left">
          <SheetTitle className="font-heading text-xl">Démarrer un projet</SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            Décrivez votre besoin — les pros qualifiés du Québec vous enverront leurs devis.
          </SheetDescription>
          {/* Progress bar */}
          <div className="mt-3 flex items-center gap-2">
            <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full bg-brand-gradient transition-all"
                style={{ width: `${(completed / 5) * 100}%` }}
              />
            </div>
            <span className="text-[10px] font-semibold text-muted-foreground">{completed}/5</span>
          </div>
        </SheetHeader>

        <div className="space-y-6 mt-4 pb-8">
          <fieldset disabled={Boolean(attempt) || submitting} className="space-y-6">
          {/* 1. Service demandé */}
          <section className="space-y-3">
            <SectionHeader step={1} title="Service demandé" subtitle="Choisissez la catégorie qui décrit le mieux votre besoin." icon={Briefcase} />
            <div className="pl-11">
              <Label className="text-xs">Catégorie *</Label>
              <Popover open={categoryOpen} onOpenChange={setCategoryOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    role="combobox"
                    aria-expanded={categoryOpen}
                    className={cn(
                      "w-full flex items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm hover:bg-accent/30 transition-colors mt-1",
                      !selectedCategory && "text-muted-foreground"
                    )}
                  >
                    <span className="truncate text-left">
                      {selectedCategory ? selectedCategory.name : "Rechercher une catégorie…"}
                    </span>
                    <ChevronsUpDown size={14} className="ml-2 opacity-50 shrink-0" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                  <Command shouldFilter>
                    <CommandInput placeholder="Tapez pour rechercher parmi toutes les catégories…" />
                    <CommandList className="max-h-[280px]">
                      <CommandEmpty>Aucune catégorie trouvée.</CommandEmpty>
                      <CommandGroup>
                        {categories.map((c) => {
                          const parts = c.slug?.split("--") ?? [];
                          const parent = parts.length > 1 ? parts[0].replace(/-/g, " ") : null;
                          return (
                            <CommandItem
                              key={c.id}
                              value={`${c.name} ${c.slug ?? ""}`}
                              onSelect={() => { setCategoryId(c.id); setCategoryOpen(false); }}
                            >
                              <Check className={cn("mr-2 h-3 w-3", categoryId === c.id ? "opacity-100" : "opacity-0")} />
                              <span className="flex-1 truncate">{c.name}</span>
                              {parent && (
                                <span className="ml-2 text-[10px] text-muted-foreground capitalize truncate max-w-[100px]">
                                  {parent}
                                </span>
                              )}
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              <p className="text-[10px] text-muted-foreground mt-1">
                Plus de {categories.length} catégories disponibles — tapez pour filtrer.
              </p>
            </div>
          </section>

          {/* 2. Détails du projet */}
          <section className="space-y-3">
            <SectionHeader step={2} title="Détails du projet" subtitle="Plus de précisions = meilleurs devis." icon={FileText} />
            <div className="pl-11 space-y-3">
              <div>
                <Label className="text-xs">Titre du projet *</Label>
                <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Ex: Rénovation cuisine, ménage hebdomadaire…" maxLength={120} />
              </div>
              <div>
                <Label className="text-xs">Description</Label>
                <Textarea value={description} onChange={e => setDescription(e.target.value)} rows={4}
                  placeholder="Décrivez ce dont vous avez besoin, vos contraintes, délais, surface, etc." maxLength={2000} />
                <p className="text-[10px] text-muted-foreground mt-1">{description.length}/2000</p>
              </div>

              {smartSuggestions.length > 0 && !categoryId && (
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
                  <p className="text-[11px] font-semibold text-primary uppercase tracking-wide">
                    Suggestions intelligentes
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 mb-2">
                    D'après votre titre, voici des catégories suggérées :
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {smartSuggestions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setCategoryId(s.id)}
                        className="text-xs px-3 py-1.5 rounded-full bg-card border border-border hover:border-primary/40 hover:text-primary transition-colors"
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Photos */}
              <div>
                <Label className="text-xs">Photos (optionnel)</Label>
                <p className="text-[10px] text-muted-foreground mb-2">Aidez les pros à mieux comprendre votre besoin.</p>
                <div className="flex flex-wrap gap-2">
                  {files.map((f, i) => (
                    <div key={i} className="relative">
                      <img src={URL.createObjectURL(f)} alt="" className="w-16 h-16 rounded-lg object-cover border border-border" />
                      <button
                        type="button"
                        onClick={() => removeFile(i)}
                        className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-foreground text-background flex items-center justify-center"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                  {files.length < 5 && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-16 h-16 rounded-lg border border-dashed border-border flex items-center justify-center text-muted-foreground hover:bg-accent"
                    >
                      <ImagePlus size={20} />
                    </button>
                  )}
                  <input ref={fileInputRef} type="file" accept="image/*" multiple hidden onChange={handleFilePick} />
                </div>
              </div>
            </div>
          </section>

          {/* 3. Localisation */}
          <section className="space-y-3">
            <SectionHeader step={3} title="Localisation" subtitle="Pour trouver les pros près de chez vous." icon={MapPin} />
            <div className="pl-11 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Ville *</Label>
                  <Input value={city} onChange={e => setCity(e.target.value)} placeholder="Montréal" />
                </div>
                <div>
                  <Label className="text-xs">Province</Label>
                  <Input value={region} onChange={e => setRegion(e.target.value)} placeholder="QC" />
                </div>
              </div>
              <div>
                <Label className="text-xs">Code postal</Label>
                <Input value={postalCode} onChange={e => setPostalCode(e.target.value)} placeholder="H2X 1Y4" />
                <p className="text-[10px] text-muted-foreground mt-1">Ville ou code postal requis.</p>
              </div>
            </div>
          </section>

          {/* 4. Budget */}
          <section className="space-y-3">
            <SectionHeader step={4} title="Budget" subtitle="Une fourchette aide les pros à mieux répondre." icon={DollarSign} />
            <div className="pl-11">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Budget min ($)</Label>
                  <Input type="number" inputMode="numeric" value={budgetMin} onChange={e => setBudgetMin(e.target.value)} placeholder="500" />
                </div>
                <div>
                  <Label className="text-xs">Budget max ($)</Label>
                  <Input type="number" inputMode="numeric" value={budgetMax} onChange={e => setBudgetMax(e.target.value)} placeholder="2000" />
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">Vous pouvez laisser vide si vous n'êtes pas sûr.</p>
            </div>
          </section>

          {/* 5. Contact / préférence */}
          <section className="space-y-3">
            <SectionHeader step={5} title="Contact et préférences" subtitle="Comment souhaitez-vous être joint ?" icon={MessageSquare} />
            <div className="pl-11">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Urgence</Label>
                  <Select value={urgency} onValueChange={setUrgency}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="urgent">Urgent</SelectItem>
                      <SelectItem value="this_week">Cette semaine</SelectItem>
                      <SelectItem value="this_month">Ce mois-ci</SelectItem>
                      <SelectItem value="flexible">Flexible</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Contact préféré</Label>
                  <Select value={contact} onValueChange={setContact}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="in_app">Messagerie QMAPS</SelectItem>
                      <SelectItem value="phone">Téléphone</SelectItem>
                      <SelectItem value="email">Courriel</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          </section>

          </fieldset>
          {publicationAlert && <p role="alert" className="text-sm">{publicationAlert}</p>}
          {attempt ? (
            <div className="space-y-2">
              {submitting && <p role="status" className="text-sm">Vérification de la publication…</p>}
              <Button type="button" variant="outline" disabled={submitting} onClick={() => void resolvePublication(attempt, "read")}>
                Vérifier la publication
              </Button>
              {canRetry && <>
                <Button type="button" disabled={submitting} onClick={() => void resolvePublication(attempt, "send")}>
                  Réessayer l’envoi
                </Button>
                <Button type="button" variant="ghost" disabled={submitting} onClick={() => {
                  setCanRetry(false);
                  setPublicationAlert("");
                  setAttempt(null);
                }}>Modifier le brouillon</Button>
              </>}
            </div>
          ) : (
            <Button type="button" onClick={handleSubmit} className="w-full rounded-full h-12 text-sm font-semibold">
              Publier le projet
            </Button>
          )}
          <p className="text-[10px] text-center text-muted-foreground">
            Gratuit • Recevez des devis de pros qualifiés du Québec.
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
};

const StartProjectSheet = (props: Props) => {
  const { user, loading } = useAuth();
  if (!loading && user) return <ProjectComposer key={user.id} {...props} />;

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent side="bottom" className="pb-8">
        <SheetHeader className="text-left">
          <SheetTitle className="font-heading text-xl">Démarrer un projet</SheetTitle>
          {loading ? (
            <SheetDescription role="status">Vérification du compte classique…</SheetDescription>
          ) : (
            <SheetDescription>
              Les demandes de devis utilisent le compte classique (connexion par courriel ou Google).
              L’identifiant QMAPS seul ne donne pas accès à ce formulaire.
            </SheetDescription>
          )}
        </SheetHeader>
        {!loading && <Button asChild className="mt-4">
          <Link to="/auth?next=project">Se connecter au compte classique</Link>
        </Button>}
      </SheetContent>
    </Sheet>
  );
};

export default StartProjectSheet;
