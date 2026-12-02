import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Check } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import type { Tables } from "@/integrations/supabase/types";

interface Props {
  open: boolean;
  onClose: () => void;
  business: Tables<"businesses">;
  onSaved: () => void;
}

const sameIds = (one: Set<string>, two: Set<string>) =>
  one.size === two.size && [...one].every(id => two.has(id));

async function readAssignments(businessId: string) {
  const { data, error } = await supabase.from("business_categories").select("category_id").eq("business_id", businessId);
  if (error || !Array.isArray(data) || data.some(row => typeof row?.category_id !== "string" || !row.category_id)) {
    throw new Error("Catégories enregistrées illisibles");
  }
  return new Set(data.map(row => row.category_id));
}

function confirmedRows(rows: unknown, businessId: string, ids: string[]) {
  if (!Array.isArray(rows) || rows.length !== ids.length || rows.some(row =>
    row?.business_id !== businessId || typeof row.category_id !== "string")) return false;
  return sameIds(new Set(rows.map(row => row.category_id)), new Set(ids));
}

const EditCategoryForm = ({ open, onClose, business, onSaved }: Props) => {
  const { toast } = useToast();
  const [categories, setCategories] = useState<Tables<"categories">[]>([]);
  const [initial, setInitial] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [readState, setReadState] = useState<"loading" | "ready" | "failed">("loading");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const active = useRef(false);
  const initialized = useRef(false);
  const reads = useRef({ revision: 0 });
  const writing = useRef(false);
  const businessId = business.id;

  const load = useCallback(async () => {
    const read = ++reads.current.revision;
    setReadState("loading");
    try {
      const [catalogue, assigned] = await Promise.all([
        initialized.current ? null : supabase.from("categories").select("*").eq("is_active", true).order("name"),
        readAssignments(businessId),
      ]);
      if (!active.current || read !== reads.current.revision) return;
      if (catalogue) {
        if (catalogue.error || !Array.isArray(catalogue.data)) throw new Error("Catalogue illisible");
        setCategories(catalogue.data);
        setSelected(new Set(assigned));
        initialized.current = true;
      }
      setInitial(assigned);
      setReadState("ready");
      return assigned;
    } catch {
      if (active.current && read === reads.current.revision) setReadState("failed");
    }
  }, [businessId]);

  useEffect(() => {
    active.current = true;
    const scope = reads.current;
    void load();
    return () => { active.current = false; scope.revision++; };
  }, [load]);

  const toggle = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter(c => c.name.toLowerCase().includes(q));
  }, [categories, filter]);

  const dirty = !sameIds(initial, selected);

  const retryRead = async () => {
    const preservingDraft = initialized.current;
    const assigned = await load();
    if (!preservingDraft || !assigned) return;
    setFeedback(sameIds(assigned, selected) ? "" : "La sélection n’a pas été entièrement enregistrée. Vos choix sont conservés.");
  };

  const handleSave = async () => {
    if (writing.current || readState !== "ready" || !dirty) return;
    writing.current = true;
    setSaving(true);
    setFeedback("");
    const toAdd = [...selected].filter(id => !initial.has(id));
    const toRemove = [...initial].filter(id => !selected.has(id));
    try {
      try {
        // Never remove current classifications until their replacements are confirmed.
        if (toAdd.length) {
          const { data, error } = await supabase.from("business_categories")
            .insert(toAdd.map(category_id => ({ business_id: businessId, category_id })))
            .select("business_id,category_id");
          if (error || !confirmedRows(data, businessId, toAdd)) throw new Error("Ajout non confirmé");
        }
        if (!active.current) return;
        if (toRemove.length) {
          const { data, error } = await supabase.from("business_categories")
            .delete().eq("business_id", businessId).in("category_id", toRemove)
            .select("business_id,category_id");
          if (error || !confirmedRows(data, businessId, toRemove)) throw new Error("Retrait non confirmé");
        }
      } catch {
        // An ambiguous write may have changed some links. Read the actual set, never replay.
      }
      if (!active.current) return;
      const assigned = await readAssignments(businessId);
      if (!active.current) return;
      setInitial(assigned);
      if (!sameIds(assigned, selected)) {
        setFeedback("La sélection n’a pas été entièrement enregistrée. Vos choix sont conservés.");
        return;
      }
      toast({ title: "Catégories mises à jour!" });
      onSaved();
      onClose();
    } catch {
      if (active.current) setReadState("failed");
    } finally {
      writing.current = false;
      if (active.current) setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={v => !v && !writing.current && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold">Modifier les catégories</DialogTitle>
        </DialogHeader>
        <DialogDescription className="text-sm text-muted-foreground mb-3">
          Aidez les clients à vous trouver sur QMAPS en choisissant les catégories qui décrivent le mieux votre entreprise.
        </DialogDescription>

        <Input
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder="Rechercher une catégorie..."
          className="rounded-lg mb-3"
        />

        <div className="max-h-72 overflow-y-auto border border-border rounded-lg divide-y divide-border">
          {readState === "loading" ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="animate-spin mr-2" size={16} /> Chargement...
            </div>
          ) : readState === "failed" && !initialized.current ? null : filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground p-4 text-center">Aucune catégorie trouvée.</p>
          ) : (
            filtered.map(cat => {
              const isSel = selected.has(cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={isSel}
                  disabled={saving || readState !== "ready"}
                  onClick={() => toggle(cat.id)}
                  className="w-full flex items-center justify-between p-3 text-left hover:bg-accent/30 transition-colors"
                >
                  <span className="flex items-center gap-2 text-sm">
                    {cat.icon && <span>{cat.icon}</span>}
                    <span className="text-foreground">{cat.name}</span>
                  </span>
                  <span
                    className={`w-5 h-5 rounded border flex items-center justify-center ${
                      isSel ? "bg-primary border-primary text-primary-foreground" : "border-border"
                    }`}
                  >
                    {isSel && <Check size={14} />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <p className="text-xs text-muted-foreground mt-2">
          {selected.size} catégorie(s) sélectionnée(s)
        </p>

        {readState === "failed" && <div className="mt-3 space-y-2">
          <p role="alert">Impossible de vérifier les catégories enregistrées.</p>
          <Button type="button" variant="outline" disabled={saving} onClick={() => void retryRead()}>Relire les catégories</Button>
        </div>}
        {feedback && <p role="alert" className="mt-3 text-sm">{feedback}</p>}
        <div className="flex gap-3 justify-end mt-4">
          <Button variant="outline" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button onClick={handleSave} disabled={saving || !dirty || readState !== "ready"}>
            {saving ? "Sauvegarde..." : "Sauvegarder"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default function EditCategoryModal(props: Props) {
  return props.open ? <EditCategoryForm key={`${props.business.owner_user_id}:${props.business.id}`} {...props} /> : null;
}
