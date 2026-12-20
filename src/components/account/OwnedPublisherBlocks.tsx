import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { directoryCandidateKey } from "@/hooks/useRecommendedBusinesses";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";
import { ownedAccountUrl } from "@/lib/ownedRoutes";

type PublisherBlock = { id: string; label: string };
const route = "me/publisher-blocks";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const rejectedSession = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  ([401, 403].includes(error.status) || (error.status === 409 && error.message === "Session modifiée"));
const readFailure = "Impossible de vérifier les éditeurs bloqués.";
const unresolvedNote = "Le déblocage n’a pas pu être confirmé.";

function verifyList(value: unknown, viewer: string): PublisherBlock[] {
  if (!value || typeof value !== "object") throw new Error(readFailure);
  const { account, items } = value as { account?: unknown; items?: unknown };
  if (account !== viewer || !Array.isArray(items)) throw new Error(readFailure);
  const seen = new Set<string>();
  return items.map(row => {
    if (typeof row?.id !== "string" || row.id.length !== 36 || !uuid.test(row.id) || seen.has(row.id) ||
        typeof row.label !== "string" || !row.label.trim()) throw new Error(readFailure);
    seen.add(row.id);
    return { id: row.id, label: row.label };
  });
}

export default function OwnedPublisherBlocks({ viewer, available, onVerifySession }: {
  viewer: string; available: boolean; onVerifySession: () => void;
}) {
  const cache = useQueryClient();
  const account = "?" + new URLSearchParams({ account: viewer });
  const queryKey = ["qmaps-publisher-blocks", viewer] as const;
  const [armed, setArmed] = useState<string | null>(null);
  const [unresolved, setUnresolved] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const refusal = useRef<QmapsRequestError | null>(null);
  const working = useRef(false);
  const mutation = useRef<AbortController | null>(null);
  useEffect(() => () => mutation.current?.abort(), []);

  function refuse(error: QmapsRequestError) {
    refusal.current = error;
    setRefused(true);
    setArmed(null);
    setNote("");
  }

  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (refusal.current) throw refusal.current;
      try { return verifyList(await ownedApiWithDeadline<unknown>(route + account, signal), viewer); }
      catch (error) {
        if (!signal.aborted && rejectedSession(error)) refuse(error);
        throw error;
      }
    },
    enabled: available && !refused,
    retry: false,
    networkMode: "always",
    gcTime: 0,
    refetchOnWindowFocus: () => !refusal.current,
    refetchOnReconnect: () => !refusal.current,
  });

  function visibilityChanged() {
    for (const scope of [["qmaps-linked-place", viewer], ["qmaps-owned-places", viewer],
      ["qmaps-public-bookmarks", viewer], [...directoryCandidateKey, viewer]]) {
      void cache.invalidateQueries({ queryKey: scope, refetchType: "none" });
    }
  }

  async function reread(id?: string, signal?: AbortSignal) {
    if (refusal.current || signal?.aborted) return;
    const verified = await query.refetch();
    if (signal?.aborted || refusal.current || !id || !verified.isSuccess || verified.data.some(row => row.id === id)) return;
    // The list establishes current absence, not who removed the block.
    setUnresolved(null);
    setNote("Cet éditeur n’est plus bloqué pour ce compte.");
    visibilityChanged();
  }

  async function refresh() {
    if (working.current || refusal.current) return;
    working.current = true;
    setBusy(true);
    setArmed(null);
    try { await reread(unresolved ?? undefined); }
    finally { working.current = false; setBusy(false); }
  }

  async function unblock(id: string) {
    if (!available || working.current || refusal.current || unresolved || armed !== id ||
        query.isFetching || !query.isSuccess || !query.data.some(row => row.id === id)) return;
    working.current = true;
    const request = new AbortController();
    mutation.current = request;
    setBusy(true);
    setArmed(null);
    setNote("");
    try {
      const receipt = await ownedApiWithDeadline<{ id?: unknown; account?: unknown; status?: unknown }>(
        route + "/" + encodeURIComponent(id) + account, request.signal, "DELETE",
      );
      if (request.signal.aborted || refusal.current) return;
      if (receipt?.id !== id || receipt.account !== viewer || receipt.status !== "unblocked") throw new Error("Reçu inattendu");
      await cache.cancelQueries({ queryKey, exact: true });
      if (request.signal.aborted || refusal.current) return;
      cache.setQueryData<PublisherBlock[]>(queryKey, values => values?.filter(row => row.id !== id));
      setNote("Éditeur débloqué.");
      visibilityChanged();
    } catch (error) {
      if (request.signal.aborted || refusal.current) return;
      if (rejectedSession(error)) refuse(error);
      else {
        setUnresolved(id);
        await reread(id, request.signal);
      }
    } finally {
      mutation.current = null;
      working.current = false;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  const locked = busy || query.isFetching;
  return <section className="space-y-3" aria-labelledby="publisher-blocks-heading">
    <h2 id="publisher-blocks-heading" className="text-2xl font-bold">Éditeurs bloqués</h2>
    <Link className="inline-block underline" to={ownedAccountUrl}>Retour à mon espace</Link>
    {!available ? <p>Ce parcours n’est pas disponible sur cette version de QMAPS.</p> : refused ? <div className="space-y-2">
      <p role="alert">Vérifiez votre connexion avant de relire vos éditeurs bloqués.</p>
      <Button type="button" variant="outline" onClick={onVerifySession}>Vérifier ma connexion</Button>
    </div> : <>
      {unresolved && <p role="alert">{unresolvedNote}</p>}
      {note && <p role="status">{note}</p>}
      {query.isPending || (query.isSuccess && !query.isFetchedAfterMount) ? <p role="status">Chargement des éditeurs bloqués…</p>
        : query.isError ? <p role="alert">{readFailure}</p>
        : !query.data.length ? <p>Aucun éditeur bloqué.</p> : <ul className="space-y-2">
          {query.data.map(row => <li key={row.id} className="space-y-2 rounded-lg border p-3">
            <p>{row.label}</p>
            {armed === row.id ? <div className="space-y-2">
              <p>Confirmez que vous souhaitez revoir les fiches de cet éditeur.</p>
              <Button type="button" disabled={locked} onClick={() => void unblock(row.id)}>Confirmer le déblocage</Button>{" "}
              <Button type="button" variant="outline" onClick={() => setArmed(null)}>Garder le blocage</Button>
            </div> : <Button type="button" variant="outline" aria-label={`Débloquer ${row.label}`} disabled={locked || !!unresolved}
              onClick={() => setArmed(row.id)}>Débloquer</Button>}
          </li>)}
        </ul>}
      {(query.isError || unresolved) && <Button type="button" variant="outline" disabled={locked} onClick={() => void refresh()}>
        Relire les éditeurs bloqués
      </Button>}
    </>}
  </section>;
}
