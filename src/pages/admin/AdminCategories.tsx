import { useEffect, useState, useCallback, useRef } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import {
  normalizeCategoryInput,
  validateCategoryInput,
  sortCategories,
  slugifyCategoryName,
  type CategoryInput,
} from "@/lib/categories";
import { buildAdminAuditLogPayload, type AdminAuditAction } from "@/lib/adminAudit";

interface Row {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  parent_id: string | null;
  is_active: boolean;
  sort_order: number;
  category_type: string;
}

const empty: CategoryInput = { name: "", slug: "", icon: "", parent_id: null, is_active: true, sort_order: 0 };

type LevelFilter = "all" | "root" | "child";
type TypeFilter = "all" | string;
type PendingCreation = { payload: Row; canRetry: boolean; rejection?: string };
const categoryColumns = "id,name,slug,icon,parent_id,is_active,sort_order,category_type";
const PAGE_SIZE_UI = 50;

function CategoryAdmin({ adminId }: { adminId: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [parentFilter, setParentFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [creation, setCreation] = useState<PendingCreation | null>(null);
  const [form, setForm] = useState<CategoryInput>(empty);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const creationId = useRef<string | null>(null);
  const creationScope = useRef<AbortController | null>(null);
  const [changingVisibility, setChangingVisibility] = useState(false);
  const changingVisibilityRef = useRef(false);
  const { toast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const pageSize = 1000; // PostgREST caps each read at 1,000 rows.
    const all: Row[] = [];
    let after: string | undefined;
    // Display order can change while the catalogue is loading. Page by its immutable ID.
    try {
      for (let i = 0; i < 20; i++) {
        let query = supabase.from("categories").select(categoryColumns)
          .order("id", { ascending: true }).limit(pageSize);
        if (after) query = query.gt("id", after);
        const { data, error } = await query;
        if (error) throw error;
        if (!Array.isArray(data)) throw new Error("Catégories indisponibles");
        all.push(...data);
        if (data.length < pageSize) break;
        after = data[data.length - 1].id;
      }
      setRows(sortCategories(all));
    } catch (error: unknown) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    creationScope.current = controller;
    void load();
    return () => controller.abort();
  }, [load]);

  const audit = async (action: AdminAuditAction, targetId: string, metadata: Record<string, unknown>, signal?: AbortSignal) => {
    const query = supabase.from("admin_audit_logs").insert(
      buildAdminAuditLogPayload({ adminUserId: adminId, action, targetType: "category", targetId, metadata }),
    );
    await (signal ? query.abortSignal(signal) : query);
  };

  const openCreate = () => {
    creationId.current = null;
    setEditing(null);
    setCreation(null);
    setForm(empty);
    setOpen(true);
  };
  const openEdit = (r: Row) => {
    setEditing(r);
    setCreation(null);
    setForm({ name: r.name, slug: r.slug, icon: r.icon ?? "", parent_id: r.parent_id, is_active: r.is_active, sort_order: r.sort_order });
    setOpen(true);
  };

  const resolveCreation = async (payload: Row, mode: "create" | "verify" | "retry") => {
    const signal = creationScope.current?.signal;
    if (submittingRef.current || !signal || signal.aborted) return;
    const reading = mode === "verify";
    const pending: PendingCreation = { payload, canRetry: false, rejection: reading ? creation?.rejection : undefined };
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const query = reading
        ? supabase.from("categories").select(categoryColumns).eq("id", payload.id)
        : supabase.from("categories").insert(payload).select(categoryColumns);
      const { data, error, status } = await query.abortSignal(signal);
      if (signal.aborted) return;
      if (!reading && status >= 400 && status < 500 && error &&
          (/^2[23]/.test(error.code) || error.code === "42501")) {
        const rejection = errorMessage(error);
        if (mode === "create") {
          creationId.current = null;
          toast({ title: "Erreur", description: rejection, variant: "destructive" });
        } else {
          setCreation({ ...pending, rejection });
        }
        return;
      }
      if (error || status !== (reading ? 200 : 201) || !Array.isArray(data)) {
        setCreation(pending);
        return;
      }
      if (reading && data.length === 0) {
        if (pending.rejection) {
          setCreation(null);
          toast({ title: "Création refusée", description: pending.rejection, variant: "destructive" });
        } else {
          setCreation({ ...pending, canRetry: true });
        }
        return;
      }
      const receipt = data.length === 1 ? data[0] : null;
      if (!receipt || !Object.entries(payload).every(([field, value]) => receipt[field as keyof Row] === value)) {
        setCreation(pending);
        return;
      }
      await audit("category_created", payload.id, { name: payload.name, slug: payload.slug }, signal).catch(() => undefined);
      if (signal.aborted) return;
      setCreation(null);
      setOpen(false);
      toast({ title: "Catégorie créée" });
      void load();
    } catch {
      if (!signal.aborted) setCreation(pending);
    } finally {
      submittingRef.current = false;
      if (!signal.aborted) setSubmitting(false);
    }
  };

  const submit = async () => {
    if (submittingRef.current || creation) return;
    const normalized = normalizeCategoryInput(form);
    const v = validateCategoryInput(normalized, { id: editing?.id });
    if (!v.ok) { toast({ title: "Validation", description: v.errors.join(" "), variant: "destructive" }); return; }
    if (!editing) {
      const existingId = creationId.current;
      const id = existingId ?? crypto.randomUUID();
      creationId.current = id;
      await resolveCreation({ ...normalized, id }, existingId ? "retry" : "create");
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      // The form edits category details and preserves the stored taxonomy type.
      const { category_type: _type, ...changes } = normalized;
      const { data, error } = await supabase.from("categories").update(changes).eq("id", editing.id)
        .select("id,name,slug,icon,parent_id,is_active,sort_order").maybeSingle();
      if (error) throw error;
      const matchingReceipt = data?.id === editing.id && Object.entries(changes)
        .every(([field, value]) => data[field as keyof typeof changes] === value);
      if (!matchingReceipt) {
        toast({ title: "Modification non confirmée", description: "Votre saisie est conservée.", variant: "destructive" });
        return;
      }
      await audit("category_updated", editing.id, { changes });
      toast({ title: "Catégorie mise à jour" });
      setOpen(false);
      void load();
    } catch (error) {
      toast({ title: "Erreur", description: errorMessage(error), variant: "destructive" });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const toggleActive = async (r: Row) => {
    if (changingVisibilityRef.current) return;
    changingVisibilityRef.current = true;
    setChangingVisibility(true);
    const next = !r.is_active;
    try {
      let confirmed = false;
      try {
        const { data, error } = await supabase.from("categories")
          .update({ is_active: next }).eq("id", r.id).eq("is_active", r.is_active)
          .select("id,is_active").maybeSingle();
        confirmed = !error && data?.id === r.id && data.is_active === next;
      } catch { /* A failed request is not a write receipt. */ }

      if (confirmed) {
        await audit(next ? "category_reactivated" : "category_deactivated", r.id, {});
        toast({ title: next ? "Catégorie réactivée" : "Catégorie désactivée" });
      } else {
        toast({
          title: "Modification non confirmée",
          description: "Vérifiez l’état actuel de la catégorie avant de réessayer.",
          variant: "destructive",
        });
      }
      await load();
    } finally {
      changingVisibilityRef.current = false;
      setChangingVisibility(false);
    }
  };

  const typeOptions = Array.from(new Set(rows.map((r) => r.category_type).filter(Boolean))).sort();
  const rootOptions = sortCategories(rows.filter((r) => !r.parent_id));

  const filteredAll = sortCategories(
    rows.filter((r) => {
      const q = search.trim().toLowerCase();
      if (q) {
        const parent = r.parent_id ? rows.find((p) => p.id === r.parent_id) : null;
        const hay = [r.name, r.slug, r.category_type, parent?.name, parent?.slug]
          .filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (levelFilter === "root" && r.parent_id) return false;
      if (levelFilter === "child" && !r.parent_id) return false;
      if (typeFilter !== "all" && r.category_type !== typeFilter) return false;
      if (parentFilter !== "all") {
        if (parentFilter === "__none__") {
          if (r.parent_id) return false;
        } else if (r.parent_id !== parentFilter) {
          return false;
        }
      }
      return true;
    }),
  );

  const totalPages = Math.max(1, Math.ceil(filteredAll.length / PAGE_SIZE_UI));
  const safePage = Math.min(page, totalPages);
  const filtered = filteredAll.slice((safePage - 1) * PAGE_SIZE_UI, safePage * PAGE_SIZE_UI);

  const parentOptions = rows.filter((r) => r.id !== editing?.id);

  return (
    <AdminLayout title="Catégories">
      <div className="flex flex-wrap gap-2 mb-3">
        <Input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder="Rechercher (nom, slug, parent, type)…"
          className="flex-1 min-w-[200px]"
        />
        <Button onClick={openCreate}>Nouvelle catégorie</Button>
      </div>
      <div className="flex flex-wrap gap-2 mb-4 text-sm">
        <select
          className="border border-border rounded-md px-2 py-1 bg-background"
          value={levelFilter}
          onChange={(e) => { setLevelFilter(e.target.value as LevelFilter); setPage(1); }}
        >
          <option value="all">Tous niveaux</option>
          <option value="root">Racines uniquement</option>
          <option value="child">Sous-catégories</option>
        </select>
        <select
          className="border border-border rounded-md px-2 py-1 bg-background"
          value={typeFilter}
          onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
        >
          <option value="all">Tous types</option>
          {typeOptions.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select
          className="border border-border rounded-md px-2 py-1 bg-background min-w-[180px]"
          value={parentFilter}
          onChange={(e) => { setParentFilter(e.target.value); setPage(1); }}
        >
          <option value="all">Tout parent</option>
          <option value="__none__">— Sans parent —</option>
          {rootOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <span className="text-xs text-muted-foreground self-center ml-auto">
          {filteredAll.length} / {rows.length} catégories
        </span>
      </div>

      {loading ? (
        <p className="text-muted-foreground">Chargement...</p>
      ) : loadError ? (
        <Card className="p-6 text-center space-y-3">
          <p className="text-destructive text-sm">Erreur : {loadError}</p>
          <Button size="sm" variant="outline" onClick={() => void load()}>Réessayer</Button>
        </Card>
      ) : filteredAll.length === 0 ? (
        <Card className="p-8 text-center"><p className="text-muted-foreground">Aucune catégorie ne correspond à ces filtres.</p></Card>
      ) : (
        <>
        <div className="space-y-2">
          {filtered.map((r) => {
            const parent = rows.find((p) => p.id === r.parent_id);
            return (
              <Card key={r.id} className="p-3 flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium">{r.name}</span>
                    <Badge variant="outline">{r.slug}</Badge>
                    {!r.is_active && <Badge variant="secondary">Inactive</Badge>}
                    {parent && <Badge variant="outline">↳ {parent.name}</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Ordre {r.sort_order} · {r.category_type}</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => openEdit(r)}>Modifier</Button>
                  <Button size="sm" variant={r.is_active ? "secondary" : "default"}
                    disabled={changingVisibility} onClick={() => void toggleActive(r)}>
                    {r.is_active ? "Désactiver" : "Réactiver"}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-between gap-2 mt-4">
            <Button size="sm" variant="outline" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Précédent</Button>
            <span className="text-xs text-muted-foreground">Page {safePage} / {totalPages}</span>
            <Button size="sm" variant="outline" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Suivant</Button>
          </div>
        )}
        </>
      )}

      <Dialog open={open} onOpenChange={(next) => { if (!submittingRef.current) setOpen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Modifier la catégorie" : "Nouvelle catégorie"}</DialogTitle>
            <DialogDescription>
              {editing ? "Le type de catégorie existant est conservé." : "La nouvelle catégorie sera de type commerce."}
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={submitting || !!creation} className="space-y-3">
            <div>
              <Label>Nom</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value, slug: form.slug || slugifyCategoryName(e.target.value) })} />
            </div>
            <div>
              <Label>Slug</Label>
              <Input value={form.slug ?? ""} onChange={(e) => setForm({ ...form, slug: e.target.value })} />
            </div>
            <div>
              <Label>Icône (emoji ou nom)</Label>
              <Input value={form.icon ?? ""} onChange={(e) => setForm({ ...form, icon: e.target.value })} />
            </div>
            <div>
              <Label>Catégorie parent</Label>
              <select
                className="w-full border border-border rounded-md px-3 py-2 bg-background text-sm"
                value={form.parent_id ?? ""}
                onChange={(e) => setForm({ ...form, parent_id: e.target.value || null })}
              >
                <option value="">— Aucune —</option>
                {parentOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <Label>Ordre d'affichage</Label>
              <Input type="number" value={form.sort_order ?? 0} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.is_active ?? true} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
              Active
            </label>
          </fieldset>
          {creation && <p role="alert" className="text-sm text-muted-foreground">{creation.canRetry
            ? "La catégorie est introuvable. Vous pouvez réessayer avec la même référence."
            : "Création non confirmée. Vérifiez la catégorie pour retrouver le résultat de l’envoi."}</p>}
          <DialogFooter>
            <Button variant="ghost" disabled={submitting} onClick={() => setOpen(false)}>Annuler</Button>
            {creation ? <>
              <Button variant={creation.canRetry ? "outline" : "default"} disabled={submitting}
                onClick={() => void resolveCreation(creation.payload, "verify")}>Vérifier la création</Button>
              {creation.canRetry && <Button disabled={submitting}
                onClick={() => void resolveCreation(creation.payload, "retry")}>Réessayer la création</Button>}
            </> : <Button disabled={submitting} onClick={submit}>{editing ? "Enregistrer" : "Créer"}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}

export default function AdminCategories() {
  const { user, loading } = useAuth();
  return user && !loading ? <CategoryAdmin key={user.id} adminId={user.id} /> : null;
}
