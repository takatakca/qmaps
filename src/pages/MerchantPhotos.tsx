import { useState, useEffect, useRef } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import MerchantPageHeader from "@/components/merchant/layout/MerchantPageHeader";
import { Plus, Trash2, Star, Link as LinkIcon, ChevronUp, ChevronDown, Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { chooseMerchantBusiness, getSavedMerchantBusinessId, requestedMerchantBusinessId } from "@/lib/merchantSelection";
import { useToast } from "@/hooks/use-toast";
import {
  addPhotoUrl,
  dedupePhotoUrls,
  isValidPhotoUrl,
  movePhotoToFront,
  removePhotoUrl,
  reorderPhotos,
} from "@/lib/businessPhotos";
import type { Tables } from "@/integrations/supabase/types";

type PhotoListing = Pick<Tables<"businesses">, "id" | "photos" | "updated_at">;
const photoListingFields = "id,photos,updated_at";
const NOT_CONFIRMED = "La mise à jour des photos n’a pas été confirmée.";
const GALLERY_CHANGED = "La galerie a changé. Relisez-la avant de modifier les photos.";
const LISTING_UNAVAILABLE = "Cette fiche n’est plus disponible dans votre galerie.";
const hasRevision = (value: unknown): value is string =>
  typeof value === "string" && value.trim() === value && Number.isFinite(Date.parse(value));

const GalleryStatus = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-screen bg-background max-w-lg mx-auto">
    <MerchantPageHeader title="Photos & Vidéos" back={-1} />
    <div className="text-center py-16 text-muted-foreground">{children}</div>
  </div>
);

const OwnedMerchantPhotos = ({ ownerId, requestedBusinessId }: { ownerId: string; requestedBusinessId?: string }) => {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const inFlight = useRef(false);

  const [business, setBusiness] = useState<PhotoListing | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [readStatus, setReadStatus] = useState<"loading" | "unavailable" | "ready">("loading");
  const [retry, setRetry] = useState(0);
  const [reloadTarget, setReloadTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [urlDraft, setUrlDraft] = useState("");
  const actionsDisabled = busy || needsReload;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const query = supabase.from("businesses").select(photoListingFields).eq("owner_user_id", ownerId);
        const exactId = reloadTarget ?? requestedBusinessId;
        const { data, error } = await (exactId ? query.eq("id", exactId) : query.order("name", { ascending: true }));
        if (cancelled) return;
        if (error || !Array.isArray(data)) throw new Error("Gallery unavailable");
        const owned = exactId
          ? data.find(row => row.id === exactId) ?? null
          : chooseMerchantBusiness(data, getSavedMerchantBusinessId(ownerId));
        if (owned && !hasRevision(owned.updated_at)) throw new Error("Gallery revision unavailable");
        setBusiness(owned);
        setPhotos(dedupePhotoUrls(owned?.photos || []));
        setNeedsReload(false);
        setSaveError("");
        setReadStatus("ready");
      } catch {
        if (!cancelled) setReadStatus("unavailable");
      }
    })();
    return () => { cancelled = true; };
  }, [ownerId, requestedBusinessId, reloadTarget, retry]);

  const runPhotoAction = async (action: () => Promise<void>) => {
    if (inFlight.current || needsReload) return;
    inFlight.current = true;
    setBusy(true);
    setSaveError("");
    try {
      await action();
    } catch {
      if (active.current) setSaveError(NOT_CONFIRMED);
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  };

  const persist = async (next: string[]) => {
    if (!business || !active.current) return false;
    try {
      const { data, error, status } = await supabase.from("businesses")
        .update({ photos: next }).eq("id", business.id).eq("owner_user_id", ownerId).eq("updated_at", business.updated_at)
        .select(photoListingFields);
      if (!active.current) return false;
      const receipt = Array.isArray(data) && data.length === 1 ? data[0] : null;
      if (!error && status === 200 && Array.isArray(data) && data.length === 0) {
        setSaveError(GALLERY_CHANGED);
      } else if (!error && status === 200 && receipt?.id === business.id && hasRevision(receipt.updated_at) &&
          receipt.updated_at !== business.updated_at && Array.isArray(receipt.photos) && receipt.photos.length === next.length &&
          receipt.photos.every((photo, index) => photo === next[index])) {
        setBusiness(receipt);
        setPhotos(next);
        return true;
      } else {
        setSaveError(NOT_CONFIRMED);
      }
    } catch {
      if (active.current) setSaveError(NOT_CONFIRMED);
    }
    if (active.current) setNeedsReload(true);
    return false;
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length || !business) return;
    const file = e.target.files[0];
    e.target.value = "";
    const ext = file.name.split(".").pop() || "jpg";
    const path = `business-photos/${business.id}/${Date.now()}.${ext}`;

    await runPhotoAction(async () => {
      const { error: uploadErr } = await supabase.storage.from("photos").upload(path, file);
      if (!active.current) return;
      if (uploadErr) {
        setSaveError("Impossible de téléverser cette photo.");
        return;
      }
      const { data: urlData } = supabase.storage.from("photos").getPublicUrl(path);
      const result = addPhotoUrl(photos, urlData.publicUrl);
      if (!result.ok) {
        setSaveError("Impossible d’ajouter ce fichier à la galerie.");
        return;
      }
      if (await persist(result.urls)) toast({ title: "Photo ajoutée!" });
      else if (active.current) setUrlDraft(current => current || urlData.publicUrl);
    });
  };

  const handleAddByUrl = async () => {
    const result = addPhotoUrl(photos, urlDraft);
    if (result.ok === false) {
      toast({
        title: result.reason === "duplicate" ? "Photo déjà ajoutée" : "URL invalide",
        description: result.reason === "invalid" ? "L'URL doit commencer par http(s)://" : undefined,
        variant: "destructive",
      });
      return;
    }
    await runPhotoAction(async () => {
      if (await persist(result.urls)) {
        setUrlDraft("");
        toast({ title: "Photo ajoutée!" });
      }
    });
  };

  const handleDelete = async (url: string) => {
    if (!confirm("Supprimer cette photo?")) return;
    await runPhotoAction(async () => {
      if (await persist(removePhotoUrl(photos, url))) toast({ title: "Photo supprimée" });
    });
  };

  const handleMoveToFront = async (url: string) => {
    await runPhotoAction(async () => {
      if (await persist(movePhotoToFront(photos, url))) toast({ title: "Ordre des photos mis à jour" });
    });
  };

  const handleMove = async (i: number, dir: -1 | 1) => {
    await runPhotoAction(async () => { await persist(reorderPhotos(photos, i, i + dir)); });
  };

  if (readStatus === "loading") return <GalleryStatus>Chargement...</GalleryStatus>;
  if (readStatus === "unavailable") {
    return <GalleryStatus>
      <p role="alert">Impossible de charger les photos du commerce.</p>
      <Button variant="outline" className="mt-3" onClick={() => { setReadStatus("loading"); setRetry(value => value + 1); }}>Réessayer</Button>
    </GalleryStatus>;
  }
  if (!business) return <GalleryStatus>{requestedBusinessId || reloadTarget
    ? LISTING_UNAVAILABLE
    : "Aucune fiche marchande à gérer."}</GalleryStatus>;

  return (
    <div className="min-h-screen bg-background pb-10 max-w-lg mx-auto">
      <MerchantPageHeader title="Photos & Vidéos" back={-1} />

      <div className="px-4 pt-4 space-y-3">
        <input ref={fileRef} type="file" accept="image/*" disabled={actionsDisabled} className="hidden" onChange={handleUpload} />
        <Button variant="default" className="w-full gap-2 rounded-xl" onClick={() => fileRef.current?.click()} disabled={actionsDisabled}>
          <Plus size={16} /> Téléverser une photo
        </Button>

        <div className="flex gap-2">
          <Input
            value={urlDraft}
            disabled={actionsDisabled}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="https://… (ajouter par URL)"
            className="flex-1"
          />
          <Button variant="outline" onClick={handleAddByUrl} disabled={actionsDisabled || !isValidPhotoUrl(urlDraft)} className="gap-1">
            <LinkIcon size={14} /> Ajouter
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          La première photo s’affiche en tête de la galerie. Réorganisez les photos avec les flèches.
          Pour modifier la bannière, retournez dans la Vitrine.
        </p>
        {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
        {needsReload && <Button type="button" variant="outline" disabled={busy} onClick={() => {
          setReloadTarget(business.id);
          setReadStatus("loading");
          setRetry(value => value + 1);
        }}>Relire la galerie</Button>}
      </div>

      <div className="px-4 pt-4">
        {photos.length === 0 ? (
          <div className="text-center py-12">
            <Camera size={48} className="mx-auto text-muted-foreground mb-3" />
            <p className="font-semibold text-foreground">Aucune photo</p>
            <p className="text-sm text-muted-foreground mt-1">Ajoutez des photos pour attirer plus de clients.</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {photos.map((url, i) => (
              <li key={url} className="flex items-center gap-3 p-2 bg-card rounded-xl border border-border">
                <div className="relative">
                  <img src={url} alt="" className="w-20 h-20 rounded-lg object-cover" onError={(e) => ((e.target as HTMLImageElement).src = "/placeholder.svg")} />
                  {i === 0 && (
                    <span className="absolute -top-1 -left-1 bg-primary text-primary-foreground text-[10px] px-1.5 py-0.5 rounded-full inline-flex items-center gap-0.5">
                      <Star size={8} className="fill-current" /> Première photo
                    </span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-muted-foreground truncate">{url}</p>
                  <div className="flex items-center gap-1 mt-2 flex-wrap">
                    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => handleMove(i, -1)} disabled={i === 0 || actionsDisabled} aria-label="Monter">
                      <ChevronUp size={14} />
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => handleMove(i, 1)} disabled={i === photos.length - 1 || actionsDisabled} aria-label="Descendre">
                      <ChevronDown size={14} />
                    </Button>
                    {i !== 0 && (
                      <Button size="sm" variant="outline" className="h-7 px-2 gap-1" onClick={() => handleMoveToFront(url)} disabled={actionsDisabled}>
                        <Star size={12} /> Mettre en première position
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive" onClick={() => handleDelete(url)} disabled={actionsDisabled} aria-label="Supprimer">
                      <Trash2 size={14} />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

const MerchantPhotos = () => {
  const { user, loading } = useAuth();
  const state = useLocation().state as { merchantGallery?: { ownerId?: unknown; businessId?: unknown } } | null;
  const [searchParams] = useSearchParams();
  const explicitId = requestedMerchantBusinessId(searchParams);
  if (loading) return <GalleryStatus>Chargement...</GalleryStatus>;
  if (!user) return <GalleryStatus>Connectez-vous pour gérer vos photos.</GalleryStatus>;
  const intent = state?.merchantGallery;
  if (intent && (intent.ownerId !== user.id || typeof intent.businessId !== "string" || !intent.businessId)) {
    return <GalleryStatus>{LISTING_UNAVAILABLE}</GalleryStatus>;
  }
  const intentId = typeof intent?.businessId === "string" ? intent.businessId : undefined;
  if (explicitId === null || (explicitId && intentId && explicitId !== intentId)) {
    return <GalleryStatus>{LISTING_UNAVAILABLE}</GalleryStatus>;
  }
  const requestedBusinessId = explicitId ?? intentId;
  return <OwnedMerchantPhotos key={JSON.stringify([user.id, requestedBusinessId])}
    ownerId={user.id} requestedBusinessId={requestedBusinessId} />;
};

export default MerchantPhotos;
