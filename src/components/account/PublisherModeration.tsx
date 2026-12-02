import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import { ownedAdminQueryKey } from "@/lib/ownedAdminQueries";
import { ownedListingUrl } from "@/lib/ownedRoutes";

export function PublicationTerms({ userId }: { userId: string }) {
  const query = useQuery({
    queryKey: ["publication-terms", userId],
    queryFn: () =>
      ownedApi<{ version: string; accepted: boolean }>("me/publication-terms"),
    retry: false,
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function accept() {
    if (!query.isSuccess || query.data.accepted) return;
    setBusy(true);
    setError("");
    try {
      await ownedApi("me/publication-terms", "PUT", {
        version: query.data.version,
      });
      await query.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action impossible");
    } finally {
      setBusy(false);
    }
  }
  // A failed refetch can keep previously accepted data in the cache.
  if (query.isPending || (query.isSuccess && query.data.accepted)) return null;
  const readStatus = query.error instanceof QmapsRequestError ? query.error.status : null;
  const retryableRead = readStatus === null || readStatus === 408 || readStatus === 429 || readStatus >= 500;
  return (
    <section className="space-y-2 rounded-lg border p-4">
      {query.error ? (
        <>
          <p role="alert">{query.error.message}</p>
          {retryableRead && <Button type="button" variant="outline" disabled={query.isFetching || busy}
            onClick={() => void query.refetch()}>
            Réessayer les conditions
          </Button>}
        </>
      ) : (
        <>
          <a
            className="underline"
            href="/terms"
            target="_blank"
            rel="noreferrer"
          >
            Lire les conditions de publication QMAPS
          </a>
          <div>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void accept()}
            >
              J’accepte les conditions de publication
            </Button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
type Report = {
  id: string;
  target_type: "user" | "business";
  target_id: string;
  source_business_id?: string | null;
  details: string;
  created_at: string;
};
const listingId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function PublisherSource({ listing }: { listing?: string | null }) {
  if (typeof listing !== "string" || listing.length !== 36 || !listingId.test(listing)) {
    return <p className="text-sm text-muted-foreground">Fiche d’origine non consignée.</p>;
  }
  return <a className="block w-fit text-sm text-primary underline" href={ownedListingUrl(listing.toLowerCase())}
    target="_blank" rel="noopener noreferrer">
    Consulter la fiche d’origine (nouvel onglet)
  </a>;
}

export function PublisherModeration({ userId }: { userId: string }) {
  const query = useQuery({
    queryKey: [...ownedAdminQueryKey(userId), "listing-reports"],
    queryFn: () => ownedApi<Report[]>("console/listing-reports"),
  });
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState("");
  async function decide(id: string, action: "hide" | "dismiss") {
    setBusy(true);
    setError("");
    try {
      await ownedApi("console/listing-reports/" + id + "/" + action, "POST");
      setConfirm("");
      await query.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Traitement impossible");
      if (e instanceof QmapsRequestError && e.status === 409) {
        // Another decision may have closed the report. Read its current state; never replay the action.
        setConfirm("");
        await query.refetch();
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2">
      <h3 className="text-xl font-semibold">
        Signalements des fiches et des éditeurs
      </h3>
      {query.isPending ? (
        <p>Chargement…</p>
      ) : query.isError ? (
        <div className="space-y-2">
          <p role="alert">{query.error.message}</p>
          <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
            Réessayer de charger les signalements
          </Button>
        </div>
      ) : query.data.length === 0 ? (
        <p>Aucun signalement ouvert.</p>
      ) : (
        <ul className="space-y-2">
          {query.data.map((r) => (
            <li key={r.id} className="space-y-2 rounded border p-3">
              <p>
                {r.target_type === "business" ? "Fiche" : "Éditeur"} ·{" "}
                {r.target_id}
              </p>
              <p>{r.details}</p>
              {r.target_type === "business" && listingId.test(r.target_id) && (
                <a className="block w-fit text-sm text-primary underline" href={ownedListingUrl(r.target_id)}
                  target="_blank" rel="noopener noreferrer">
                  Consulter la fiche publique (nouvel onglet)
                </a>
              )}
              {r.target_type === "user" && <PublisherSource listing={r.source_business_id} />}
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => void decide(r.id, "dismiss")}
              >
                Classer sans action
              </Button>
              {confirm === r.id ? (
                <>
                  <p>
                    {r.target_type === "user"
                      ? "Les fiches de cet éditeur seront masquées et ses publications suspendues."
                      : "La fiche sera retirée du catalogue."}
                  </p>
                  <Button
                    disabled={busy}
                    variant="destructive"
                    onClick={() => void decide(r.id, "hide")}
                  >
                    Confirmer
                  </Button>
                  <Button variant="outline" onClick={() => setConfirm("")}>
                    Annuler
                  </Button>
                </>
              ) : (
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => setConfirm(r.id)}
                >
                  {r.target_type === "business"
                    ? "Masquer la fiche"
                    : "Suspendre les publications"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
