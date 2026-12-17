import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import MerchantPageHeader from "@/components/merchant/layout/MerchantPageHeader";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Plus, Pencil, Trash2, Loader2, EyeOff, Eye, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { chooseMerchantBusiness, getSavedMerchantBusinessId, requestedMerchantBusinessId } from "@/lib/merchantSelection";
import { useToast } from "@/hooks/use-toast";
import {
  formatPriceCents,
  groupMenuItemsByCategory,
  parseMenuPriceCents,
} from "@/lib/menuItems";
import type { Tables } from "@/integrations/supabase/types";

interface DraftFields {
  name: string;
  description: string;
  category: string;
  price_dollars: string;
  photo_url: string;
  is_available: boolean;
  sort_order: number;
}
type Draft = DraftFields & { id?: string };

const emptyDraft = (): Draft => ({
  name: "",
  description: "",
  category: "",
  price_dollars: "",
  photo_url: "",
  is_available: true,
  sort_order: 0,
});

type MenuWriteReceipt = Pick<Tables<"business_menu_items">, "id" | "business_id">;
type MenuCreateFields = Pick<Tables<"business_menu_items">,
  "name" | "description" | "category" | "price_cents" | "photo_url" | "is_available" | "sort_order">;
type MenuItem = MenuWriteReceipt & MenuCreateFields & Pick<Tables<"business_menu_items">, "updated_at" | "currency">;
type MenuSnapshot = Omit<MenuItem, "currency">;
type MenuCreateAttempt = {
  id: string;
  businessId: string;
  changes: MenuCreateFields;
  revision: number;
};
type MenuCreateRecovery = { attempt: MenuCreateAttempt; status: "unconfirmed" | "absent" | "session-changed" };
const menuWriteFields = "id,business_id,name,description,category,price_cents,photo_url,is_available,sort_order,updated_at";

const hasMenuRevision = (value: unknown): value is string =>
  typeof value === "string" && value.trim() === value && Number.isFinite(Date.parse(value));

function exactMenuWrite(
  row: MenuSnapshot | null,
  id: string,
  businessId: string,
  changes: MenuCreateFields,
): row is MenuSnapshot {
  return row?.id === id && row.business_id === businessId && hasMenuRevision(row.updated_at) &&
    (Object.keys(changes) as (keyof MenuCreateFields)[]).every(key => row[key] === changes[key]);
}

const menuDraftFields = (item: MenuSnapshot): DraftFields => ({
  name: item.name,
  description: item.description ?? "",
  category: item.category ?? "",
  price_dollars: item.price_cents != null ? (item.price_cents / 100).toFixed(2).replace(".", ",") : "",
  photo_url: item.photo_url ?? "",
  is_available: item.is_available !== false,
  sort_order: item.sort_order ?? 0,
});

function requireMenuReceipt(data: MenuWriteReceipt | null, error: unknown, businessId: string, itemId?: string) {
  if (error || !data?.id || data.business_id !== businessId || (itemId && data.id !== itemId)) {
    throw new Error("menu_write_not_confirmed");
  }
}

type MenuRead = {
  businessId: string;
  status: "loading" | "ready" | "failed";
  items: MenuItem[];
};

const MENU_LISTING_UNAVAILABLE = "Cette fiche n’est plus disponible dans votre menu.";

function MerchantMenuEditor({ ownerId, businessId }: { ownerId: string; businessId?: string }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [business, setBusiness] = useState<Tables<"businesses"> | null>(null);
  const [loading, setLoading] = useState(true);
  const [businessError, setBusinessError] = useState(false);
  const [menu, setMenu] = useState<MenuRead | null>(null);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [editBase, setEditBase] = useState<MenuSnapshot | null>(null);
  const [createRecovery, setCreateRecovery] = useState<MenuCreateRecovery | null>(null);
  const draftRevision = useRef(0);
  const [saving, setSaving] = useState(false);
  const [priceInvalid, setPriceInvalid] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const menuFileRef = useRef<HTMLInputElement>(null);
  const imageUpload = useRef<symbol | null>(null);
  const menuWrite = useRef(false);
  const createRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => createRequest.current?.abort(), []);
  const reads = useRef({ active: false, businesses: 0, menu: 0 });
  const ownMenu = menu && menu.businessId === business?.id ? menu : null;
  const menuReady = ownMenu?.status === "ready";
  const canEdit = menuReady && !saving;
  const latestItem = editBase && ownMenu?.items.find(item => item.id === editBase.id);
  const needsLatestItem = Boolean(editBase && (!latestItem || !hasMenuRevision(latestItem.updated_at) ||
    latestItem.updated_at !== editBase.updated_at));

  const updateDraft = (changes: Partial<Draft>) => {
    draftRevision.current++;
    setEditing(current => current ? { ...current, ...changes } : current);
  };

  const dismissDraft = () => {
    if (menuWrite.current) return;
    imageUpload.current = null;
    setCreateRecovery(null);
    setUploadingImage(false);
    setEditBase(null);
    setEditing(null);
  };

  const handleMenuImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length || !business || !menuReady || !editing || imageUpload.current || menuWrite.current) return;
    const file = e.target.files[0];
    e.target.value = "";
    const ext = file.name.split(".").pop() || "jpg";
    const path = `businesses/${business.id}/menu/${Date.now()}.${ext}`;
    const upload = Symbol();
    imageUpload.current = upload;
    setUploadingImage(true);
    try {
      const { error: uploadErr } = await supabase.storage.from("photos").upload(path, file);
      if (imageUpload.current !== upload) return;
      if (uploadErr) throw uploadErr;
      const { data: urlData } = supabase.storage.from("photos").getPublicUrl(path);
      updateDraft({ photo_url: urlData.publicUrl });
    } catch {
      if (imageUpload.current === upload) {
        toast({ title: "Impossible de téléverser la photo", description: "Votre saisie est conservée.", variant: "destructive" });
      }
    } finally {
      if (imageUpload.current === upload) {
        imageUpload.current = null;
        setUploadingImage(false);
      }
    }
  };

  const fetchMenu = useCallback(async (businessId: string) => {
    const scope = reads.current;
    if (!scope.active) return;
    const request = ++scope.menu;
    setMenu(current => ({
      businessId, status: "loading", items: current?.businessId === businessId ? current.items : [],
    }));
    try {
      const { data, error } = await supabase
        .from("business_menu_items")
        .select("*")
        .eq("business_id", businessId)
        .order("category", { ascending: true })
        .order("sort_order", { ascending: true });
      if (error || !Array.isArray(data) || data.some(item => item?.business_id !== businessId)) {
        throw new Error("menu_read_unconfirmed");
      }
      if (request === scope.menu) setMenu({ businessId, status: "ready", items: data });
    } catch {
      if (request === scope.menu) {
        setMenu(current => ({
          businessId, status: "failed", items: current?.businessId === businessId ? current.items : [],
        }));
      }
    }
  }, []);

  const fetchBusiness = useCallback(async () => {
    const scope = reads.current;
    if (!scope.active) return;
    const request = ++scope.businesses;
    setLoading(true);
    setBusinessError(false);
    try {
      const rows = supabase.from("businesses").select("*").eq("owner_user_id", ownerId);
      const { data, error } = await (businessId ? rows.eq("id", businessId) : rows.order("name", { ascending: true }));
      if (error || !Array.isArray(data) || data.some(row => row?.owner_user_id !== ownerId)) {
        throw new Error("menu_business_read_unconfirmed");
      }
      if (request !== scope.businesses) return;
      const next = businessId ? data.find(row => row.id === businessId) ?? null
        : chooseMerchantBusiness(data, getSavedMerchantBusinessId(ownerId));
      setBusiness(next);
      if (next) void fetchMenu(next.id);
    } catch {
      if (request === scope.businesses) setBusinessError(true);
    } finally {
      if (request === scope.businesses) setLoading(false);
    }
  }, [ownerId, businessId, fetchMenu]);

  useEffect(() => {
    const scope = reads.current;
    scope.active = true;
    void fetchBusiness();
    return () => {
      scope.active = false;
      scope.businesses++;
      scope.menu++;
      imageUpload.current = null;
    };
  }, [fetchBusiness]);

  const openDraft = (draft: Draft, base: MenuSnapshot | null = null) => {
    if (!menuReady || menuWrite.current) return;
    imageUpload.current = null;
    draftRevision.current++;
    setCreateRecovery(null);
    setUploadingImage(false);
    setPriceInvalid(false);
    setEditBase(base);
    setEditing(draft);
  };
  const startNew = () => openDraft(emptyDraft());
  const startEdit = (item: MenuItem) => openDraft({ id: item.id, ...menuDraftFields(item) }, item);
  const useLatestItem = () => {
    if (!editing || !editBase || !latestItem || !canEdit || !hasMenuRevision(latestItem.updated_at)) return;
    const earlier = menuDraftFields(editBase);
    const latest = menuDraftFields(latestItem);
    const edited = (Object.keys(earlier) as (keyof DraftFields)[])
      .filter(field => editing[field] !== earlier[field]);
    const retained = Object.fromEntries(edited.map(field => [field, editing[field]]));
    setEditBase(latestItem);
    setEditing({ id: latestItem.id, ...latest, ...retained });
  };

  const runMenuWrite = async (businessId: string, failureTitle: string, write: () => Promise<void | false>, readOnly = false) => {
    if (!reads.current.active || (!readOnly && !menuReady) || menuWrite.current) return;
    menuWrite.current = true;
    setSaving(true);
    let refresh = true;
    try {
      refresh = await write() !== false;
    } catch {
      if (reads.current.active) toast({
        title: failureTitle, description: "Vérifiez le menu avant de réessayer.", variant: "destructive",
      });
    } finally {
      try {
        // A missing receipt does not prove the write failed. Read back; never replay.
        if (refresh) await fetchMenu(businessId);
      } finally {
        menuWrite.current = false;
        if (reads.current.active) setSaving(false);
      }
    }
  };

  function confirmCreate(attempt: MenuCreateAttempt, row: MenuSnapshot) {
    setCreateRecovery(null);
    toast({ title: "Article ajouté" });
    const changedDuringCreate = draftRevision.current !== attempt.revision;
    setEditBase(changedDuringCreate ? row : null);
    setEditing(current => current && changedDuringCreate ? { ...current, id: attempt.id } : null);
  }

  async function readCreate(attempt: MenuCreateAttempt, authorization: string, signal: AbortSignal) {
    try {
      const { data, error } = await supabase.from("business_menu_items").select(menuWriteFields)
        .eq("business_id", attempt.businessId).eq("id", attempt.id).limit(2)
        .setHeader("Authorization", authorization).abortSignal(signal);
      if (signal.aborted || !reads.current.active) return;
      if (!error && Array.isArray(data) && data.length === 0) setCreateRecovery({ attempt, status: "absent" });
      else if (!error && Array.isArray(data) && data.length === 1 &&
          exactMenuWrite(data[0], attempt.id, attempt.businessId, attempt.changes)) confirmCreate(attempt, data[0]);
      else setCreateRecovery({ attempt, status: "unconfirmed" });
    } catch {
      if (!signal.aborted && reads.current.active) setCreateRecovery({ attempt, status: "unconfirmed" });
    }
  }

  async function runCreate(attempt: MenuCreateAttempt, verifyOnly = false) {
    if (attempt.businessId !== business?.id || business.owner_user_id !== ownerId) return;
    await runMenuWrite(attempt.businessId, "Ajout non confirmé", async () => {
      const active = new AbortController();
      createRequest.current = active;
      const { signal } = active;
      try {
        const { data, error } = await supabase.auth.getSession();
        if (signal.aborted || !reads.current.active) return false;
        if (error || data.session?.user.id !== ownerId || !data.session.access_token) {
          setCreateRecovery({ attempt, status: "session-changed" });
          return false;
        }
        // Keep this operation bound to the checked session even if the SDK
        // resolves its default Authorization header after an account change.
        const authorization = `Bearer ${data.session.access_token}`;
        if (!verifyOnly) {
          try {
            const { data: row, error: writeError } = await supabase.from("business_menu_items")
              .insert({ ...attempt.changes, id: attempt.id, business_id: attempt.businessId })
              .select(menuWriteFields).setHeader("Authorization", authorization).abortSignal(signal).maybeSingle();
            if (signal.aborted || !reads.current.active) return false;
            if (!writeError && exactMenuWrite(row, attempt.id, attempt.businessId, attempt.changes)) {
              confirmCreate(attempt, row);
              return;
            }
          } catch { /* Only a re-read of this ID can resolve an uncertain creation. */ }
        }
        if (!signal.aborted && reads.current.active) await readCreate(attempt, authorization, signal);
        if (signal.aborted || !reads.current.active) return false;
      } catch {
        if (!signal.aborted && reads.current.active) {
          setCreateRecovery({ attempt, status: "session-changed" });
        }
        return false;
      } finally {
        if (createRequest.current === active) createRequest.current = null;
      }
    }, verifyOnly);
  }

  const handleSave = async () => {
    if (!business || !menuReady || !editing || createRecovery || needsLatestItem || imageUpload.current || menuWrite.current) return;
    if (!editing.name.trim()) {
      toast({ title: "Nom requis", variant: "destructive" });
      return;
    }
    if (editing.photo_url && !/^https?:\/\//i.test(editing.photo_url)) {
      toast({ title: "URL de photo invalide", description: "L'URL doit commencer par http(s)://", variant: "destructive" });
      return;
    }
    const priceCents = parseMenuPriceCents(editing.price_dollars);
    if (priceCents === undefined) {
      setPriceInvalid(true);
      return;
    }
    setPriceInvalid(false);
    const changes: MenuCreateFields = {
      name: editing.name.trim(),
      description: editing.description.trim() || null,
      category: editing.category.trim() || null,
      price_cents: priceCents,
      photo_url: editing.photo_url.trim() || null,
      is_available: editing.is_available,
      sort_order: editing.sort_order ?? 0,
    };
    if (!editing.id) {
      await runCreate({ id: crypto.randomUUID(), businessId: business.id, changes, revision: draftRevision.current });
      return;
    }
    if (!editBase || !hasMenuRevision(editBase.updated_at)) return;
    const revision = draftRevision.current;
    await runMenuWrite(business.id, "Enregistrement non confirmé", async () => {
      const { data, error } = await supabase.from("business_menu_items").update(changes)
        .eq("id", editBase.id).eq("business_id", business.id).eq("updated_at", editBase.updated_at)
        .select(menuWriteFields).maybeSingle();
      if (!reads.current.active) return;
      if (error || !exactMenuWrite(data, editBase.id, business.id, changes) || data.updated_at === editBase.updated_at) {
        throw new Error("menu_write_not_confirmed");
      }
      toast({ title: "Article mis à jour" });
      const changedDuringEdit = draftRevision.current !== revision;
      setEditBase(changedDuringEdit ? data : null);
      if (!changedDuringEdit) setEditing(null);
    });
  };

  const handleDelete = async (id: string) => {
    if (!business || !menuReady || menuWrite.current || !confirm("Supprimer cet article du menu?")) return;
    await runMenuWrite(business.id, "Suppression non confirmée", async () => {
      const { data, error } = await supabase.from("business_menu_items").delete()
        .eq("id", id).eq("business_id", business.id).select("id,business_id").maybeSingle();
      if (!reads.current.active) return;
      requireMenuReceipt(data, error, business.id, id);
      toast({ title: "Article supprimé" });
    });
  };

  const toggleAvailability = async (item: MenuItem) => {
    if (!business || !menuReady) return;
    await runMenuWrite(business.id, "Visibilité non confirmée", async () => {
      const { data, error } = await supabase.from("business_menu_items")
        .update({ is_available: !item.is_available })
        .eq("id", item.id).eq("business_id", business.id).select("id,business_id").maybeSingle();
      if (!reads.current.active) return;
      requireMenuReceipt(data, error, business.id, item.id);
    });
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center"><p role="status" className="text-muted-foreground">Chargement...</p></div>;
  }
  if (businessError) {
    return <div className="min-h-screen bg-background max-w-lg mx-auto">
      <MerchantPageHeader title="Menu" back="/merchant" />
      <div className="p-4 space-y-2">
        <p role="alert">Impossible de charger vos commerces.</p>
        <Button type="button" variant="outline" onClick={() => void fetchBusiness()}>Réessayer</Button>
      </div>
    </div>;
  }
  if (!business && businessId) return <p role="alert" className="p-4 text-muted-foreground">{MENU_LISTING_UNAVAILABLE}</p>;
  if (!business) {
    return <div className="min-h-screen flex items-center justify-center"><p className="text-muted-foreground">Aucune entreprise trouvée.</p></div>;
  }

  const grouped = groupMenuItemsByCategory(ownMenu?.items ?? []);

  return (
    <div className="min-h-screen bg-background max-w-lg mx-auto pb-12">
      <MerchantPageHeader title="Menu" back="/merchant" right={<Button size="sm" onClick={startNew} disabled={!canEdit} className="gap-1"><Plus size={14} /> Ajouter</Button>} />

      <div className="px-4 pt-4 space-y-6">
        {ownMenu?.status === "failed" ? (
          <div className="space-y-2">
            <p role="alert">Impossible de charger le menu.</p>
            {grouped.length > 0 && <p className="text-sm text-muted-foreground">Dernière lecture confirmée, en lecture seule.</p>}
            <Button type="button" variant="outline" onClick={() => void fetchMenu(business.id)}>Réessayer</Button>
          </div>
        ) : !menuReady && <p role="status" className="text-sm text-muted-foreground">Chargement du menu…</p>}
        {menuReady && saving && !editing && <p role="status" className="text-sm text-muted-foreground">Modification du menu…</p>}
        {menuReady && grouped.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-sm text-muted-foreground mb-3">Aucun article au menu.</p>
            <Button onClick={startNew} disabled={!canEdit} variant="outline" className="rounded-full gap-2">
              <Plus size={14} /> Ajouter un premier article
            </Button>
          </div>
        ) : (
          grouped.map((group) => (
            <div key={group.category}>
              <h2 className="font-heading font-semibold text-foreground mb-2">{group.category}</h2>
              <div className="space-y-2">
                {group.items.map((item) => (
                  <div key={item.id} className="flex items-start gap-3 p-3 bg-card rounded-xl border border-border">
                    {item.photo_url && (
                      <img src={item.photo_url} alt="" className="w-14 h-14 rounded-lg object-cover shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className={`text-sm font-semibold ${item.is_available ? "text-foreground" : "text-muted-foreground line-through"}`}>
                          {item.name}
                        </p>
                        {item.price_cents != null && (
                          <span className="text-sm font-semibold text-foreground ml-auto">
                            {formatPriceCents(item.price_cents, item.currency)}
                          </span>
                        )}
                      </div>
                      {item.description && (
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{item.description}</p>
                      )}
                      <div className="flex items-center gap-3 mt-2">
                        <button
                          onClick={() => toggleAvailability(item)}
                          disabled={!canEdit}
                          className="text-xs text-muted-foreground inline-flex items-center gap-1"
                        >
                          {item.is_available ? <><Eye size={12} /> Visible</> : <><EyeOff size={12} /> Masqué</>}
                        </button>
                        <button
                          onClick={() => startEdit(item)}
                          disabled={!canEdit}
                          className="text-xs text-primary inline-flex items-center gap-1"
                        >
                          <Pencil size={12} /> Modifier
                        </button>
                        <button
                          onClick={() => handleDelete(item.id)}
                          disabled={!canEdit}
                          className="text-xs text-destructive inline-flex items-center gap-1"
                        >
                          <Trash2 size={12} /> Supprimer
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      <Dialog open={!!editing} onOpenChange={(v) => !v && dismissDraft()}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing?.id ? "Modifier l'article" : "Nouvel article"}</DialogTitle>
            <DialogDescription>Enregistrez les modifications pour mettre à jour votre menu.</DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="space-y-3">
              {createRecovery && (
                <div className="space-y-2">
                  <p role="alert">{createRecovery.status === "absent"
                    ? "L’ajout initial n’apparaît pas dans le menu. Votre saisie est conservée."
                    : createRecovery.status === "session-changed" ? "La connexion a changé. Votre saisie est conservée."
                      : "L’ajout de cet article n’a pas été confirmé. Votre saisie est conservée."}</p>
                  {createRecovery.status === "absent" ? (
                    <Button type="button" variant="outline" disabled={!canEdit || uploadingImage}
                      onClick={() => void runCreate(createRecovery.attempt)}>Réessayer l’ajout initial</Button>
                  ) : (
                    <Button type="button" variant="outline" disabled={saving}
                      onClick={() => void runCreate(createRecovery.attempt, true)}>Vérifier cet article</Button>
                  )}
                </div>
              )}
              {ownMenu?.status === "failed" && (
                <div className="space-y-2">
                  <p role="alert">Impossible de charger le menu. Votre saisie est conservée.</p>
                  <Button type="button" variant="outline" disabled={saving}
                    onClick={() => void fetchMenu(business.id)}>Relire le menu</Button>
                </div>
              )}
              {menuReady && needsLatestItem && (
                <div className="space-y-2">
                  <p role="alert">{latestItem
                    ? "L’article a changé. Reprenez depuis la version relue pour conserver vos modifications."
                    : "L’article n’est plus dans ce menu. Votre saisie est conservée."}</p>
                  {latestItem && hasMenuRevision(latestItem.updated_at) && (
                    <Button type="button" variant="outline" disabled={!canEdit || uploadingImage}
                      onClick={useLatestItem}>Reprendre avec la version relue</Button>
                  )}
                </div>
              )}
              <div>
                <label className="text-xs text-muted-foreground">Nom *</label>
                <Input
                  value={editing.name}
                  maxLength={120}
                  onChange={(e) => updateDraft({ name: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Description</label>
                <Textarea
                  value={editing.description}
                  rows={3}
                  maxLength={500}
                  onChange={(e) => updateDraft({ description: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-muted-foreground">Catégorie</label>
                  <Input
                    value={editing.category}
                    maxLength={60}
                    onChange={(e) => updateDraft({ category: e.target.value })}
                    placeholder="Plats, Boissons…"
                  />
                </div>
                <div>
                  <label htmlFor="menu-price" className="text-xs text-muted-foreground">Prix (CAD)</label>
                  <Input
                    id="menu-price"
                    value={editing.price_dollars}
                    inputMode="decimal"
                    aria-invalid={priceInvalid}
                    aria-describedby={priceInvalid ? "menu-price-error" : undefined}
                    onChange={(e) => {
                      updateDraft({ price_dollars: e.target.value });
                      setPriceInvalid(false);
                    }}
                    placeholder="12,99"
                  />
                  {priceInvalid && (
                    <p id="menu-price-error" role="alert" className="mt-1 text-xs text-destructive">
                      Entrez un prix en CAD avec au plus deux décimales, par exemple 12,50, ou laissez le champ vide.
                    </p>
                  )}
                </div>
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Photo de l'article</label>
                {editing.photo_url && (
                  <div className="relative w-24 h-24 mb-2">
                    <img src={editing.photo_url} alt="" className="w-full h-full object-cover rounded-lg" onError={(e) => ((e.target as HTMLImageElement).src = "/placeholder.svg")} />
                    <button
                      type="button"
                      onClick={() => updateDraft({ photo_url: "" })}
                      disabled={uploadingImage || saving}
                      className="absolute -top-1 -right-1 bg-destructive text-destructive-foreground rounded-full w-5 h-5 flex items-center justify-center"
                      aria-label="Retirer la photo"
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
                <input
                  ref={menuFileRef}
                  type="file"
                  accept="image/*"
                  disabled={uploadingImage || saving}
                  className="hidden"
                  onChange={handleMenuImageUpload}
                />
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => menuFileRef.current?.click()} disabled={!canEdit || uploadingImage}>
                    {uploadingImage ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} Téléverser
                  </Button>
                </div>
                <Input
                  value={editing.photo_url}
                  onChange={(e) => updateDraft({ photo_url: e.target.value })}
                  disabled={uploadingImage || saving}
                  placeholder="ou collez une URL https://…"
                  className="mt-2"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">Disponible</span>
                <Switch
                  checked={editing.is_available}
                  onCheckedChange={(v) => updateDraft({ is_available: v })}
                />
              </div>
              <div className="flex gap-3 justify-end pt-2">
                <Button variant="outline" onClick={dismissDraft} disabled={saving}>Annuler</Button>
                <Button onClick={handleSave} disabled={!canEdit || uploadingImage || needsLatestItem || Boolean(createRecovery)}>
                  {saving ? <Loader2 size={14} className="animate-spin mr-2" /> : null}
                  Sauvegarder
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function MerchantMenu() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const businessId = requestedMerchantBusinessId(searchParams);
  if (!user?.id) return <p role="status" className="p-4 text-muted-foreground">Connectez-vous pour gérer le menu.</p>;
  if (businessId === null) return <p role="alert" className="p-4 text-muted-foreground">{MENU_LISTING_UNAVAILABLE}</p>;
  return <MerchantMenuEditor key={JSON.stringify([user.id, businessId])} ownerId={user.id} businessId={businessId} />;
}
