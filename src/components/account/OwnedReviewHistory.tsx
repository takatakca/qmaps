import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ownedApiWithDeadline, QmapsRequestError, type QmapsUser } from "@/lib/ownedApi";
import { ownedAccountUrl, ownedListingUrl } from "@/lib/ownedRoutes";

type Status = "visible" | "hidden" | "needs_review";
type Item = {
  reviewId: string; placeId: string | null; placeName: string | null; status: Status;
  createdAt: string; updatedAt: string; rating: number; body: string | null; bodyTruncated: boolean;
};
type Page = { items: Item[]; truncated: boolean };
const unavailable = "L’historique des avis n’est pas disponible sur ce serveur.";
const cannotRead = "Impossible de vérifier vos avis.";
const reconnect = "Reconnectez-vous au compte qui a écrit ces avis.";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const date = new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", dateStyle: "medium" });
const validId = (v: unknown): v is string => typeof v === "string" && v.length === 36 && uuid.test(v);
const validDate = (v: unknown): v is string => typeof v === "string" && iso.test(v) && Number.isFinite(Date.parse(v));
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

function reviewPage(payload: unknown, viewer: string): Page {
  const data = record(payload);
  if (!data || data.account !== viewer || !Array.isArray(data.items) || data.items.length > 25 ||
    typeof data.truncated !== "boolean" || (data.truncated && data.items.length !== 25)) throw new Error(cannotRead);
  const seen = new Set<string>();
  const items = data.items.map((item): Item => {
    const row = record(item);
    if (!row) throw new Error(cannotRead);
    const { reviewId, placeId, placeName, status, createdAt, updatedAt, rating, body, bodyTruncated } = row;
    const linked = validId(placeId) && typeof placeName === "string" && placeName.trim().length > 0 && Array.from(placeName).length <= 500;
    if ((!linked && (placeId !== null || placeName !== null)) ||
      !validId(reviewId) || seen.has(reviewId) || !validDate(createdAt) || !validDate(updatedAt) ||
      (status !== "visible" && status !== "hidden" && status !== "needs_review") ||
      typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5 ||
      typeof bodyTruncated !== "boolean" || (body !== null && typeof body !== "string") ||
      (typeof body === "string" && Array.from(body).length > 4000) ||
      (bodyTruncated && (typeof body !== "string" || Array.from(body).length !== 4000))) throw new Error(cannotRead);
    seen.add(reviewId);
    return {
      reviewId, placeId: linked && typeof placeId === "string" ? placeId : null,
      placeName: linked && typeof placeName === "string" ? placeName : null,
      status, createdAt, updatedAt, rating, body: typeof body === "string" ? body : null, bodyTruncated,
    };
  });
  return { items, truncated: data.truncated };
}

function statusLabel(item: Item) {
  if (item.status === "hidden") return "Avis masqué";
  if (item.status === "needs_review") return "Avis en cours d’examen";
  return item.placeId ? "Avis publié" : "Avis non masqué par la modération";
}

export default function OwnedReviewHistory({ viewer, available }: { viewer: string; available: boolean }) {
  const [verifyNotice, setVerifyNotice] = useState("");
  const [verifying, setVerifying] = useState(false);
  const processing = useRef<AbortController | null>(null);
  useEffect(() => () => { const active = processing.current; processing.current = null; active?.abort(); }, []);
  const query = useQuery({
    enabled: available, queryKey: ["qmaps-private-review-history", viewer], gcTime: 0, retry: false,
    refetchOnReconnect: false, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => reviewPage(await ownedApiWithDeadline<unknown>(
      "me/reviews?" + new URLSearchParams({ account: viewer }), signal), viewer),
  });
  const code = query.error instanceof QmapsRequestError ? query.error.status : null;
  const blocked = code === 401 || code === 403 || code === 409;

  async function verify() {
    if (!available || processing.current) return;
    const task = new AbortController();
    processing.current = task;
    setVerifying(true); setVerifyNotice("");
    try {
      const { id: current } = await ownedApiWithDeadline<QmapsUser>("me", task.signal);
      if (task.signal.aborted) return;
      if (current !== viewer) { setVerifyNotice(reconnect); return; }
      await query.refetch();
    } catch (error) {
      if (!task.signal.aborted) setVerifyNotice(error instanceof QmapsRequestError && error.status === 401
        ? reconnect : "Impossible de vérifier votre connexion.");
    } finally {
      if (processing.current === task) { processing.current = null; setVerifying(false); }
    }
  }

  return <section aria-labelledby="qmaps-my-reviews" className="space-y-4">
    <h2 id="qmaps-my-reviews" className="text-2xl font-bold">Mes avis</h2>
    <Link to={ownedAccountUrl} className="underline">Retour à mon espace</Link>
    {!available || code === 404 ? <p role="alert">{unavailable}</p>
      : blocked ? <div className="space-y-2">
        <p role="alert">{verifyNotice || reconnect}</p>
        <Button type="button" variant="outline" disabled={verifying || query.isFetching} onClick={() => void verify()}>
          Vérifier ma connexion
        </Button>
      </div>
      : query.isPending || query.isFetching ? <p role="status">Vérification de vos avis…</p>
      : <>
        <Button type="button" variant="outline" onClick={() => void query.refetch()}>Relire mes avis</Button>
        {query.isError ? <p role="alert">{cannotRead}</p> : <>
          {query.data.truncated && <p className="text-sm text-muted-foreground">Seuls vos 25 avis les plus récents sont affichés.</p>}
          {query.data.items.length === 0 && <p>Aucun avis enregistré pour ce compte.</p>}
          {query.data.items.length > 0 && <ul className="space-y-3">
            {query.data.items.map(item => <li key={item.reviewId} className="space-y-2 rounded-lg border p-4">
              <h3 className="font-semibold">{item.placeName ?? "Fiche indisponible dans l’annuaire"}</h3>
              <p>{item.rating}/5 · {statusLabel(item)} · <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time></p>
              {item.body !== null && <p className="whitespace-pre-wrap break-words">{item.body}</p>}
              {item.bodyTruncated && <p className="text-sm text-muted-foreground">Texte abrégé dans cet historique.</p>}
              {item.placeId && <Link to={ownedListingUrl(item.placeId)} className="underline">Ouvrir la fiche publique</Link>}
            </li>)}
          </ul>}
        </>}
      </>}
  </section>;
}
