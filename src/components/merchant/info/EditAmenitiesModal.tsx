import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toJson } from "@/lib/json";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import type { Tables } from "@/integrations/supabase/types";
import { Loader2, X } from "lucide-react";
import {
  BOOLEAN_GROUPS,
  CHOICE_GROUPS,
  parseAttributes,
  sanitizeAttributes,
  toLegacyAmenities,
  type StructuredAttributes,
} from "@/lib/businessAttributes";

interface Props {
  open: boolean;
  onClose: () => void;
  business: Tables<"businesses">;
  onSaved: () => Promise<void> | void;
  isRefreshing?: boolean;
}

const cloneAttrs = (a: StructuredAttributes): StructuredAttributes => ({
  boolean: { ...a.boolean },
  single: { ...a.single },
  multi: Object.fromEntries(Object.entries(a.multi).map(([k, v]) => [k, [...v]])),
});

const snapshot = (attrs: StructuredAttributes) => ({
  attributes: toJson(attrs),
  amenities: toLegacyAmenities(attrs),
});
const orderedJson = (value: unknown) => JSON.stringify(value, (_key, item) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item);
type SaveAttempt = {
  attrs: StructuredAttributes;
  source: "manual" | "auto";
  check: "required" | "failed" | "different";
};
type AmenitiesReceipt = Pick<Tables<"businesses">, "id" | "owner_user_id" | "attributes" | "amenities">;
const exactAmenities = (row: AmenitiesReceipt, attrs: StructuredAttributes) => {
  const expected = snapshot(attrs);
  return orderedJson(row.attributes) === orderedJson(expected.attributes) &&
    orderedJson(row.amenities) === orderedJson(expected.amenities);
};
const columns = "id,owner_user_id,attributes,amenities";

function EditAmenitiesForm({ onClose, business, onSaved, isRefreshing = false, ownerId }: Props & { ownerId: string }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [autoSave, setAutoSave] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<SaveAttempt | null>(null);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);

  const incoming = useMemo(
    () => parseAttributes({ attributes: business.attributes, amenities: business.amenities }),
    [business.attributes, business.amenities]
  );
  const previousIncoming = useRef(incoming);
  const [state, setState] = useState<StructuredAttributes>(() => cloneAttrs(incoming));
  const [baseline, setBaseline] = useState<StructuredAttributes>(() => cloneAttrs(incoming));

  const hasChanges = useMemo(
    () => orderedJson(state) !== orderedJson(baseline),
    [state, baseline]
  );
  useEffect(() => {
    if (previousIncoming.current === incoming) return;
    previousIncoming.current = incoming;
    if (!hasChanges && !unconfirmed && !saving) {
      setState(cloneAttrs(incoming));
      setBaseline(cloneAttrs(incoming));
    }
  }, [incoming, hasChanges, unconfirmed, saving]);

  const controlsDisabled = saving || isRefreshing;
  const mustRead = Boolean(unconfirmed && unconfirmed.check !== "different");
  const optionsDisabled = controlsDisabled || mustRead;

  const setBoolean = (key: string, value: boolean) =>
    setState((prev) => ({ ...prev, boolean: { ...prev.boolean, [key]: value } }));

  const setSingle = (groupId: string, value: string) =>
    setState((prev) => {
      const next = { ...prev.single };
      if (next[groupId] === value) delete next[groupId];
      else next[groupId] = value;
      return { ...prev, single: next };
    });

  const toggleMulti = (groupId: string, value: string) =>
    setState((prev) => {
      const cur = prev.multi[groupId] ?? [];
      let nextVals: string[];
      if (value === "None") {
        nextVals = cur.includes("None") ? [] : ["None"];
      } else {
        const without = cur.filter((v) => v !== "None");
        nextVals = without.includes(value)
          ? without.filter((v) => v !== value)
          : [...without, value];
      }
      const nextMulti = { ...prev.multi };
      if (nextVals.length === 0) delete nextMulti[groupId];
      else nextMulti[groupId] = nextVals;
      return { ...prev, multi: nextMulti };
    });

  const confirm = useCallback(async (attempt: SaveAttempt, signal: AbortSignal, reread = false) => {
    setUnconfirmed(null);
    setBaseline(cloneAttrs(attempt.attrs));
    setState(cloneAttrs(attempt.attrs));
    setSavedNotice(attempt.source === "auto" && !reread ? "Enregistré automatiquement" : "Commodités enregistrées");
    toast({ title: "Commodités sauvegardées" });
    try { await onSaved(); } catch { /* A summary refresh cannot invalidate the confirmed receipt. */ }
    if (!signal.aborted && attempt.source === "manual") onClose();
  }, [onClose, onSaved, toast]);

  const handleSave = useCallback(async (source: "manual" | "auto") => {
    if (request.current || isRefreshing || !hasChanges || mustRead || (source === "auto" && unconfirmed)) return;
    const attempt: SaveAttempt = { attrs: sanitizeAttributes(state), source, check: "required" };
    const active = new AbortController();
    request.current = active;
    setSaving(true);
    setSavedNotice(null);
    try {
      const { data, error } = await supabase.from("businesses").update(snapshot(attempt.attrs))
        .eq("id", business.id).eq("owner_user_id", ownerId).select(columns).abortSignal(active.signal).maybeSingle();
      if (active.signal.aborted) return;
      if (error || data?.id !== business.id || data.owner_user_id !== ownerId || !exactAmenities(data, attempt.attrs))
        throw new Error("Unconfirmed amenities");
      await confirm(attempt, active.signal);
    } catch {
      if (!active.signal.aborted) {
        setAutoSave(false);
        setUnconfirmed(attempt);
      }
    } finally {
      if (!active.signal.aborted) {
        request.current = null;
        setSaving(false);
      }
    }
  }, [business.id, confirm, hasChanges, isRefreshing, mustRead, ownerId, state, unconfirmed]);

  const verify = async () => {
    if (!unconfirmed || unconfirmed.check === "different" || request.current || isRefreshing) return;
    const active = new AbortController();
    request.current = active;
    setSaving(true);
    try {
      const { data, error } = await supabase.from("businesses").select(columns)
        .eq("id", business.id).eq("owner_user_id", ownerId).abortSignal(active.signal).maybeSingle();
      if (active.signal.aborted) return;
      if (error || data?.id !== business.id || data.owner_user_id !== ownerId ||
        !("attributes" in data) || !("amenities" in data))
        throw new Error("Unconfirmed amenities read");
      if (exactAmenities(data, unconfirmed.attrs)) await confirm(unconfirmed, active.signal, true);
      else setUnconfirmed({ ...unconfirmed, check: "different" });
    } catch {
      if (!active.signal.aborted) setUnconfirmed({ ...unconfirmed, check: "failed" });
    } finally {
      if (!active.signal.aborted) {
        request.current = null;
        setSaving(false);
      }
    }
  };

  useEffect(() => {
    if (!autoSave || isRefreshing || saving || !hasChanges || unconfirmed) return;
    const timeout = setTimeout(() => {
      void handleSave("auto");
    }, 500);
    return () => clearTimeout(timeout);
  }, [autoSave, handleSave, hasChanges, isRefreshing, saving, unconfirmed]);

  return (
    <div className="fixed inset-0 z-50 bg-black/80">
      <div className="fixed inset-x-0 top-1/2 z-50 mx-auto w-full max-w-md -translate-y-1/2 border bg-background p-6 shadow-lg sm:rounded-lg">
        <div className="absolute right-4 top-4">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-sm opacity-70 transition-opacity hover:opacity-100">
            <X className="h-4 w-4" />
            <span className="sr-only">Close</span>
          </button>
        </div>
        <div className="max-h-[85vh] overflow-y-auto pr-1">
          <div className="mb-4 text-center sm:text-left">
            <h2 className="font-heading text-xl font-bold text-foreground">Amenities and more</h2>
          </div>
          <p className="text-sm text-muted-foreground mb-2">
            Select the amenities you offer. They will appear on your QMAPS listing.
          </p>

          <div className="mb-4 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-foreground">Auto-save</p>
                <p className="text-xs text-muted-foreground">Save each Commodités change automatically.</p>
              </div>
              <button
                type="button"
                onClick={() => setAutoSave((prev) => !prev)}
                disabled={controlsDisabled || Boolean(unconfirmed)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  autoSave ? "bg-primary text-primary-foreground" : "bg-card text-foreground border border-border"
                } ${controlsDisabled ? "opacity-50" : ""}`}
              >
                {autoSave ? "On" : "Off"}
              </button>
            </div>
            {savedNotice && <p className="mt-2 text-xs text-primary">{savedNotice}</p>}
          </div>
          {unconfirmed && <div className="mb-4 space-y-2">
            <p role="alert" className="text-sm">L’enregistrement des commodités n’a pas été confirmé. Votre saisie est conservée.
              {unconfirmed.check === "failed" && " Impossible de relire les commodités de cette fiche."}
              {unconfirmed.check === "different" && " Les valeurs relues sont différentes. Vous pouvez réessayer manuellement."}
            </p>
            {unconfirmed.check !== "different" && <Button type="button" variant="outline" disabled={controlsDisabled} onClick={() => void verify()}>
              Vérifier les commodités enregistrées
            </Button>}
          </div>}

          {isRefreshing ? (
            <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-lg border border-border bg-muted/20">
              <Loader2 size={20} className="animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Chargement des commodités actuelles…</p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Boolean Yes/No groups */}
              {BOOLEAN_GROUPS.map((group) => (
                <div key={group.id} data-group-id={group.id}>
                  <h3 className="font-heading font-bold text-foreground mb-2 text-base">{group.title}</h3>
                  <div className="divide-y divide-border">
                    {group.options.map((opt) => {
                      const isYes = state.boolean[opt.key] === true;
                      const isNo = state.boolean[opt.key] === false;
                      return (
                        <div key={opt.key} className="flex items-center justify-between py-2.5">
                          <span className="text-sm text-foreground flex-1 pr-3">{opt.label}</span>
                          <div className="flex gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={optionsDisabled}
                              onClick={() => setBoolean(opt.key, true)}
                              className={`text-xs px-3.5 py-1.5 rounded-full font-medium transition-colors ${
                                isYes
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-muted text-muted-foreground hover:bg-accent"
                              } ${optionsDisabled ? "opacity-50" : ""}`}
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              disabled={optionsDisabled}
                              onClick={() => setBoolean(opt.key, false)}
                              className={`text-xs px-3.5 py-1.5 rounded-full font-medium transition-colors ${
                                isNo
                                  ? "bg-foreground text-background"
                                  : "bg-transparent text-muted-foreground hover:bg-accent"
                              } ${optionsDisabled ? "opacity-50" : ""}`}
                            >
                              No
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {/* Choice (single/multi-select) groups */}
              {CHOICE_GROUPS.map((group) => (
                <div key={group.id} data-group-id={group.id}>
                  <h3 className="font-heading font-bold text-foreground mb-2 text-base">{group.title}</h3>
                  <div className="flex flex-wrap gap-2">
                    {group.options.map((opt) => {
                      const isActive =
                        group.kind === "single"
                          ? state.single[group.id] === opt.key
                          : (state.multi[group.id] ?? []).includes(opt.key);
                      return (
                        <button
                          type="button"
                          key={opt.key}
                          disabled={optionsDisabled}
                          onClick={() =>
                            group.kind === "single"
                              ? setSingle(group.id, opt.key)
                              : toggleMulti(group.id, opt.key)
                          }
                          className={`text-sm px-4 py-2 rounded-full font-medium border transition-colors ${
                            isActive
                              ? "bg-primary text-primary-foreground border-primary"
                              : "bg-card text-foreground border-border hover:border-primary/40"
                          } ${optionsDisabled ? "opacity-50" : ""}`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Save bar */}
          <div className="flex gap-3 justify-end pt-4 border-t border-border mt-4">
            <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button
              onClick={() => void handleSave("manual")}
              disabled={controlsDisabled || !hasChanges || mustRead}
              className="min-w-[120px]"
            >
              {saving ? <Loader2 size={14} className="animate-spin mr-2" /> : null}
              Save
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function EditAmenitiesModal(props: Props) {
  const { user } = useAuth();
  if (!props.open || !user || props.business.owner_user_id !== user.id) return null;
  return <EditAmenitiesForm key={`${user.id}:${props.business.id}`} {...props} ownerId={user.id} />;
}
