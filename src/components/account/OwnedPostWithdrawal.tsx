import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import OwnedPostEditor, { type PublishedPostFields } from "@/components/account/OwnedPostEditor";

type Phase = "confirm" | "notAttempted" | "writing" | "checking" | "uncertain" | "published" | "session" | "withdrawn";
type Attempt = { id: string; phase: Phase };
type Scope = {
  records: Record<string, Attempt | undefined>;
  busy: Set<string>;
  save: (place: string, attempt?: Attempt) => void;
};
const WithdrawalContext = createContext<Scope | null>(null);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function OwnedPostWithdrawalScope({ children }: { children: ReactNode }) {
  const [records, setRecords] = useState<Scope["records"]>({});
  const busy = useRef(new Set<string>());
  // Keep only the exact post's identifier while the current account is verified.
  // No copy of the post is written to browser storage.
  function save(place: string, attempt?: Attempt) {
    setRecords(previous => ({ ...previous, [place]: attempt }));
  }
  return <WithdrawalContext.Provider value={{ records, busy: busy.current, save }}>{children}</WithdrawalContext.Provider>;
}

function receiptStatus(value: unknown, place: string, id: string) {
  if (!value || typeof value !== "object" || !("id" in value) || value.id !== id ||
      !("placeId" in value) || value.placeId !== place || !("status" in value)) return null;
  return value.status === "withdrawn" || value.status === "published" ? value.status : null;
}

const refusedSession = (error: unknown) => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

export function OwnedMerchantPosts({ viewer, place, available, editAvailable, posts, refreshing, onManagementMissing, onVerifySession, onWithdrawn, onEdited }: {
  viewer: string;
  place: string;
  available: boolean;
  editAvailable: boolean;
  posts: Array<{ id: string; title: string; body: string }>;
  refreshing: boolean;
  onManagementMissing: () => Promise<boolean>;
  onVerifySession: () => void;
  onWithdrawn: (id: string) => void;
  onEdited: (id: string, fields: PublishedPostFields) => void;
}) {
  const scoped = useContext(WithdrawalContext);
  if (!scoped) throw new Error("Post withdrawal scope required");
  const { records, busy, save } = scoped;
  const key = viewer + ":" + place;
  const attempt = available ? records[key] : undefined;
  const active = attempt && attempt.phase !== "withdrawn";
  const inProgress = attempt?.phase === "writing" || attempt?.phase === "checking";
  const selected = posts.find(post => post.id === attempt?.id);
  // Withdrawal receipts survive navigation, but a late 404 must not refresh
  // the management view for another listing.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [editing, setEditing] = useState<string | null>(null);
  const editingVisible = editAvailable && editing !== null;
  function set(id: string, phase: Phase) { save(key, { id, phase }); }
  function finish(id: string) {
    set(id, "withdrawn");
    onWithdrawn(id);
  }
  async function request(id: string, method: "DELETE" | "GET") {
    const resource = "places/" + encodeURIComponent(place) + "/posts/" + encodeURIComponent(id) + "?" +
      new URLSearchParams({ account: viewer });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const result = await ownedApi<unknown>(resource, method, undefined, controller.signal);
      if (controller.signal.aborted) return null;
      return receiptStatus(result, place, id);
    } catch (error) {
      if (mounted.current && error instanceof QmapsRequestError && error.status === 404) void onManagementMissing();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  async function read(id: string) {
    set(id, "checking");
    try {
      const status = await request(id, "GET");
      if (status === "withdrawn") finish(id);
      else set(id, status === "published" ? "published" : "uncertain");
    } catch (error) {
      set(id, refusedSession(error) ? "session" : "uncertain");
    }
  }
  async function actOn(id: string, method: "DELETE" | "GET") {
    if (!available || !uuid.test(id) || busy.has(key) || (method === "DELETE" && refreshing)) return;
    busy.add(key);
    try {
      if (method === "GET") return await read(id);
      set(id, "writing");
      try {
        if (await request(id, "DELETE") === "withdrawn") {
          finish(id);
          return;
        }
      } catch (error) {
        if (refusedSession(error)) { set(id, "session"); return; }
        if (error instanceof QmapsRequestError && error.status === 503 && error.code === "post_withdrawal_not_attempted") {
          set(id, "notAttempted");
          return;
        }
        if (error instanceof QmapsRequestError && error.status !== 408 && error.status < 500) {
          set(id, "uncertain");
          return;
        }
      }
      // A lost response does not mean the write failed. Check only this exact
      // attempt, and never infer success from absence in the public feed.
      await read(id);
    } finally {
      busy.delete(key);
    }
  }
  const confirmation = (attempt?.phase === "confirm" || attempt?.phase === "notAttempted") &&
    <section className="space-y-2 rounded border p-3" aria-label="Confirmation du retrait">
    {attempt.phase === "notAttempted" && <p role="alert">Le retrait n’a pas commencé. Vous pouvez le confirmer à nouveau ou annuler.</p>}
    <p>{selected ? <>Retirer « {selected.title} » de la fiche publique&nbsp;?</> : <>Retirer cette actualité de la fiche publique&nbsp;?</>}</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" disabled={refreshing} onClick={() => void actOn(attempt.id, "DELETE")}>Confirmer le retrait</Button>
      <Button type="button" variant="outline" onClick={() => save(key)}>Annuler</Button>
    </div>
  </section>;
  return <>
    {posts.filter(post => attempt?.phase !== "withdrawn" || post.id !== attempt.id).map(post => <Card key={post.id} className="space-y-2 p-4">
      <h3 className="font-bold">{post.title}</h3>
      <p>{post.body}</p>
      {uuid.test(post.id) && <div className="flex flex-wrap gap-2">
        {editAvailable && editing !== post.id && <Button type="button" variant="outline" size="sm"
          disabled={!!active || editingVisible || refreshing} onClick={() => setEditing(post.id)}>Modifier l’actualité</Button>}
        {available && <Button type="button" variant="outline" size="sm" disabled={!!active || editingVisible || refreshing}
          onClick={() => set(post.id, "confirm")}>Retirer l’actualité</Button>}
      </div>}
      {editingVisible && editing === post.id && <OwnedPostEditor place={place} viewer={viewer} id={post.id}
        refreshing={refreshing} onManagementMissing={onManagementMissing}
        onClose={() => setEditing(null)} onSaved={fields => onEdited(post.id, fields)} />}
      {post.id === selected?.id && confirmation}
    </Card>)}
    {editingVisible && !posts.some(post => post.id === editing) && <div className="space-y-2">
      <p role="status">L’actualité ne figure plus dans cette liste.</p>
      <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Fermer l’éditeur</Button>
    </div>}
    {!selected && confirmation}
    {inProgress && <p role="status">{attempt?.phase === "writing" ? "Retrait en cours…" : "Vérification du retrait…"}</p>}
    {attempt?.phase === "withdrawn" && <p role="status">Actualité retirée de la fiche publique.</p>}
    {attempt && ["uncertain", "published", "session"].includes(attempt.phase) && <section className="space-y-2">
      <p role="alert">{attempt.phase === "published" ? "Cette actualité est encore publiée selon le reçu relu."
        : attempt.phase === "session" ? "La session doit être vérifiée. Le retrait reste à confirmer."
        : "Le retrait n’a pas pu être confirmé."}</p>
      <div className="flex flex-wrap gap-2">
        {attempt.phase === "session" && <Button type="button" variant="outline" onClick={onVerifySession}>Vérifier ma connexion</Button>}
        <Button type="button" variant="outline" disabled={refreshing} onClick={() => void actOn(attempt.id, "GET")}>Vérifier le retrait</Button>
        {attempt.phase === "published" && <Button type="button" variant="outline" disabled={refreshing}
          onClick={() => set(attempt.id, "confirm")}>Reprendre le retrait</Button>}
        <Button type="button" variant="ghost" onClick={() => save(key)}>Fermer le suivi</Button>
      </div>
    </section>}
  </>;
}
