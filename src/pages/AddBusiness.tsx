import { businessWebsite } from "@/lib/businessWebsite";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, X, Search, Store, MapPin, User, Briefcase } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import BottomNav from "@/components/BottomNav";
import type { BusinessSearchHit } from "@/lib/business";

type Step = "relationship" | "search" | "form";

const receiptColumns = "id,name,address,city,owner_user_id,is_claimed";
type BusinessReceipt = { id: string; name: string; address: string; city: string; owner_user_id: string | null; is_claimed: boolean };

function exactReceipt(data: unknown, expected: BusinessReceipt) {
  if (!Array.isArray(data) || data.length !== 1) return false;
  const row = data[0];
  return row?.id === expected.id && row.name === expected.name && row.address === expected.address
    && row.city === expected.city && row.owner_user_id === expected.owner_user_id && row.is_claimed === false;
}

function BusinessSubmissionForm({ user }: { user: { id: string } }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [step, setStep] = useState<Step>("relationship");
  const [relationship, setRelationship] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<BusinessSearchHit[]>([]);
  const [form, setForm] = useState({ name: "", address: "", city: "", phone: "", website: "", description: "" });
  const [submitting, setSubmitting] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchRequest = useRef(0);
  const submitInFlight = useRef(false);
  const requestId = useRef<string | null>(null);
  const writeScope = useRef<AbortController | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<BusinessReceipt | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    writeScope.current = controller;
    return () => {
      searchRequest.current += 1;
      controller.abort();
      writeScope.current = null;
    };
  }, []);

  const searchBusinesses = async (q: string) => {
    const request = ++searchRequest.current;
    setQuery(q);
    setSearchError(null);
    // Hide old-query results immediately, not only when the new request finishes.
    setResults([]);
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      setSearchLoading(false);
      return;
    }
    setSearchLoading(true);
    try {
      const { data, error } = await supabase.from("businesses")
        .select("id, name, address, image_url")
        .ilike("name", `%${term.slice(0, 100)}%`)
        .limit(10);
      if (request !== searchRequest.current) return;
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error("Recherche non confirmée.");
      setResults(data);
    } catch {
      if (request !== searchRequest.current) return;
      setResults([]);
      setSearchError("Impossible de vérifier les commerces avec ce nom.");
    } finally {
      if (request === searchRequest.current) setSearchLoading(false);
    }
  };

  const finishSubmission = (receipt: BusinessReceipt) => {
    const ownListing = receipt.owner_user_id === user.id;
    if (ownListing) saveMerchantBusinessId(user.id, receipt.id);
    toast({ title: "Commerce ajouté!", description: "L’ajout de la fiche est confirmé. Cela ne valide pas une revendication." });
    navigate(ownListing ? "/merchant" : "/");
  };

  const handleSubmit = async () => {
    if (submitInFlight.current) return;
    if (unconfirmed) return;
    const signal = writeScope.current?.signal;
    if (!signal || signal.aborted) return;
    if (form.name.trim().length < 2 || form.address.trim().length < 3 || form.city.trim().length < 2) {
      toast({ title: "Nom, adresse et ville requis", variant: "destructive" });
      return;
    }
    const website = businessWebsite(form.website);
    if (form.website.trim() && !website) {
      toast({ title: "Adresse de site web invalide", description: "Entrez le domaine du commerce ou son adresse HTTP ou HTTPS.", variant: "destructive" });
      return;
    }
    if (!requestId.current) requestId.current = crypto.randomUUID();
    const expected = {
      id: requestId.current,
      name: form.name.trim(),
      address: form.address.trim(),
      city: form.city.trim(),
      owner_user_id: relationship === "owner" ? user.id : null,
      is_claimed: false,
    };
    submitInFlight.current = true;
    setSubmitting(true);
    setNotice("");
    try {
      const { data, error } = await supabase.from("businesses").insert({
        ...expected,
        region: "QC",
        phone: form.phone.trim() || null,
        website,
        description: form.description.trim() || null,
      }).select(receiptColumns).abortSignal(signal);
      if (signal.aborted) return;
      if (error || !exactReceipt(data, expected)) throw new Error("Ajout non confirmé");
      finishSubmission(expected);
    } catch {
      if (signal.aborted) return;
      setUnconfirmed(expected);
      setNotice("Ajout non confirmé. Vérifiez la fiche avant de renvoyer.");
    } finally {
      submitInFlight.current = false;
      if (!signal.aborted) setSubmitting(false);
    }
  };

  const verifyAddition = async () => {
    if (submitInFlight.current || !unconfirmed) return;
    const signal = writeScope.current?.signal;
    if (!signal || signal.aborted) return;
    submitInFlight.current = true;
    setSubmitting(true);
    try {
      const { data, error } = await supabase.from("businesses").select(receiptColumns)
        .eq("id", unconfirmed.id).limit(2).abortSignal(signal);
      if (signal.aborted) return;
      if (error || !Array.isArray(data)) throw new Error("Lecture non confirmée");
      if (exactReceipt(data, unconfirmed)) finishSubmission(unconfirmed);
      else if (data.length === 0) {
        setUnconfirmed(null);
        setNotice("Aucune fiche correspondante n’a été trouvée. Votre saisie est conservée.");
      } else throw new Error("Reçu différent");
    } catch {
      if (!signal.aborted) setNotice("L’ajout reste non confirmé. La vérification de cette fiche est indisponible.");
    } finally {
      submitInFlight.current = false;
      if (!signal.aborted) setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-3">
          <button disabled={submitting || !!unconfirmed} onClick={() => step === "relationship" ? navigate(-1) : setStep(step === "form" ? "search" : "relationship")}>
            <ArrowLeft size={22} className="text-foreground" />
          </button>
          <h1 className="font-heading text-lg font-bold text-foreground">
            {step === "relationship" ? "Ajouter un commerce" : step === "search" ? "Chercher un commerce" : "Nouveau commerce"}
          </h1>
        </div>
        <button disabled={submitting} onClick={() => navigate(-1)}><X size={22} className="text-muted-foreground" /></button>
      </div>

      {step === "relationship" && (
        <div className="px-4 pt-8">
          <div className="text-center mb-8">
            <div className="w-48 h-32 bg-muted rounded-2xl mx-auto flex items-center justify-center mb-4">
              <Store size={48} className="text-muted-foreground" />
            </div>
            <h2 className="font-heading text-lg font-bold text-foreground">Ajouter un commerce</h2>
            <p className="text-sm text-muted-foreground mt-2">Quel est votre lien avec ce commerce?</p>
          </div>
          <div className="space-y-3">
            <button onClick={() => { setRelationship("customer"); setStep("search"); }} className="w-full p-4 border border-border rounded-xl text-center text-foreground font-medium hover:bg-accent/50 transition-colors flex items-center justify-center gap-3">
              <User size={20} /> Je suis un client
            </button>
            <button onClick={() => { setRelationship("owner"); setStep("search"); }} className="w-full p-4 border border-border rounded-xl text-center text-foreground font-medium hover:bg-accent/50 transition-colors flex items-center justify-center gap-3">
              <Briefcase size={20} /> Je suis propriétaire ou gestionnaire
            </button>
          </div>
        </div>
      )}

      {step === "search" && (
        <div className="px-4 pt-4">
          <div className="relative mb-4">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Chercher un commerce..."
              value={query}
              onChange={e => searchBusinesses(e.target.value)}
              className="pl-10 rounded-xl"
            />
          </div>
          <h3 className="font-heading font-bold text-foreground mb-3">Résultats de recherche</h3>
          {searchLoading && <p role="status" className="text-sm text-muted-foreground mb-3">Recherche en cours…</p>}
          {searchError && <div className="space-y-2 mb-3">
            <p role="alert" className="text-sm text-destructive">{searchError}</p>
            <Button type="button" variant="outline" onClick={() => void searchBusinesses(query)}>Relancer la recherche</Button>
          </div>}
          {!searchLoading && !searchError && query.trim().length >= 2 && results.length === 0 && (
            <p className="text-sm text-muted-foreground mb-3">Aucun commerce trouvé avec ce nom.</p>
          )}
          <div className="divide-y divide-border">
            {results.map(b => (
              <button key={b.id} onClick={() => navigate(`/business/${b.id}`)} className="w-full flex items-center gap-3 py-3">
                <img src={b.image_url || "/placeholder.svg"} alt="" className="w-14 h-14 rounded-lg object-cover" />
                <div className="text-left">
                  <p className="text-sm font-semibold text-foreground">{b.name}</p>
                  <p className="text-xs text-muted-foreground">{b.address}</p>
                </div>
              </button>
            ))}
          </div>
          <button disabled={searchLoading || !!searchError} onClick={() => setStep("form")} className="w-full mt-6 py-3 text-sm font-medium text-primary disabled:opacity-60">
            Commerce introuvable? Ajoutez-le →
          </button>
        </div>
      )}

      {step === "form" && (
        <div className="px-4 pt-4 space-y-4">
          <fieldset className="space-y-4" disabled={submitting || !!unconfirmed}>
            <Input placeholder="Nom du commerce *" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className="rounded-xl" />
            <Input placeholder="Adresse *" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} className="rounded-xl" />
            <Input aria-label="Ville du commerce" placeholder="Ville * (Québec)" value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))} className="rounded-xl" />
            <Input placeholder="Téléphone" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} className="rounded-xl" />
            <Input placeholder="Site web" value={form.website} onChange={e => setForm(f => ({ ...f, website: e.target.value }))} className="rounded-xl" />
            <Textarea placeholder="Description" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} rows={3} className="rounded-xl" />
          </fieldset>
          {notice && <p role={unconfirmed ? "alert" : "status"} className="text-sm">{notice}</p>}
          {unconfirmed && <Button type="button" variant="outline" disabled={submitting} onClick={() => void verifyAddition()}>
            Vérifier l’ajout
          </Button>}
          <Button onClick={handleSubmit} className="w-full rounded-full" disabled={submitting || !!unconfirmed}>
            {submitting ? "Ajout..." : "Ajouter le commerce"}
          </Button>
        </div>
      )}

      <BottomNav />
    </div>
  );
}

export default function AddBusiness() {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  if (user && !loading) return <BusinessSubmissionForm key={user.id} user={user} />;
  return <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto flex flex-col items-center justify-center px-4">
    <Store size={48} className="text-muted-foreground mb-4" aria-hidden="true" />
    {loading ? <p role="status">Vérification de la connexion…</p> : (
      <>
        <p className="text-foreground font-semibold mb-4">Connectez-vous pour ajouter un commerce</p>
        <Button onClick={() => navigate("/auth?next=add-business")} className="rounded-full">Se connecter</Button>
      </>
    )}
    <BottomNav />
  </div>;
}
