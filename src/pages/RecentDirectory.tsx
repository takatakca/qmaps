import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { focusManager, onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, History } from "lucide-react";
import { Link } from "react-router-dom";
import OwnedLogin from "@/components/account/OwnedLogin";
import Seo from "@/components/Seo";
import { Button } from "@/components/ui/button";
import { directoryPreferenceKey } from "@/hooks/useRecommendedBusinesses";
import { currentDirectoryAccount, directoryAccountKey } from "@/hooks/useDirectoryAccount";
import { ownedListingUrl, ownedRecentDirectoryUrl } from "@/lib/ownedRoutes";
import { recentDirectory, recentPlaceLimit, type HistoryPlace, type HistoryTarget } from "@/lib/recentDirectory";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

const historyKey = ["qmaps-recent-directory"] as const;
type Dismissal = HistoryTarget & (
  | { phase: "confirm"; selected: HistoryPlace }
  | { phase: "saving" | "verify" | "notSent" | "notApplied" }
);

export default function RecentDirectory({ standalone = false, footer }: { standalone?: boolean; footer?: ReactNode }) {
  const cache = useQueryClient();
  const [holdingRecovery, setHoldingRecovery] = useState(false);
  const [dismissal, setDismissal] = useState<Dismissal | null>(null);
  const active = useRef<{ controller: AbortController; sent: boolean } | null>(null);
  useLayoutEffect(() => () => { active.current?.controller.abort(); }, []);
  const history = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => withOwnedRequestDeadline(signal, bounded => recentDirectory(bounded, dismissal)),
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  const { refetch } = history;
  useLayoutEffect(() => {
    // Registration and recovery must keep their one-time receipt on screen.
    if (holdingRecovery) return;
    const refresh = (resuming: boolean) => {
      if (!resuming || !focusManager.isFocused()) return;
      // An account check started before this refresh must not send a late PUT.
      // Once sent, keep the original request and its receipt verification alive.
      if (active.current && !active.current.sent) {
        active.current.controller.abort();
        active.current = null;
        setDismissal(previous => previous?.phase === "saving" ? { ...previous, phase: "notSent" } : previous);
      }
      // Automatic refetches can reuse a final identity check from the previous
      // session. Cancel only running reads. Paused reads have not started yet.
      void cache.cancelQueries({ queryKey: historyKey, exact: true, fetchStatus: "fetching" });
      void refetch({ cancelRefetch: false });
    };
    const unsubscribeFocus = focusManager.subscribe(refresh);
    const unsubscribeOnline = onlineManager.subscribe(refresh);
    return () => { unsubscribeFocus(); unsubscribeOnline(); };
  }, [cache, holdingRecovery, refetch]);
  const sessionDenied = history.error instanceof QmapsRequestError && [401, 409].includes(history.error.status);
  const account = sessionDenied ? undefined : history.data?.account;
  const action = dismissal?.account === account ? dismissal : null;
  useLayoutEffect(() => {
    if (dismissal && dismissal.account !== account) {
      active.current?.controller.abort();
      active.current = null;
      setDismissal(null);
    } else if (dismissal?.phase === "confirm") {
      const current = history.data?.places.find(place => place.id === dismissal.id);
      const { name, city, address } = dismissal.selected;
      if (!current || current.name !== name || current.city !== city || current.address !== address) setDismissal(null);
    }
  }, [account, dismissal, history.data]);

  async function confirmDismissal() {
    if (!action || action.phase !== "confirm" || active.current || !history.isSuccess || history.isFetching) return;
    const controller = new AbortController();
    const { signal } = controller;
    const request = { controller, sent: false };
    active.current = request;
    const target = { account: action.account, id: action.id };
    setDismissal({ ...target, phase: "saving" });
    let phase: Dismissal["phase"] = "notSent";
    try {
      // Another tab can change the cookie after this page was rendered.
      const current = await withOwnedRequestDeadline(signal, currentDirectoryAccount);
      if (signal.aborted || current !== action.account || !onlineManager.isOnline()) return;
      request.sent = true;
      phase = "verify";
      await withOwnedRequestDeadline(signal, bounded => ownedApi(
        "me/directory-preferences/" + encodeURIComponent(action.id), "PUT",
        { action: "dismiss", accountId: action.account }, bounded, 204,
      ));
    } catch (error) {
      // The PUT can confirm a refusal or rollback. Another tab may still have dismissed the listing.
      if (phase === "verify" && error instanceof QmapsRequestError && error.status === 503 &&
          (error.code === "directory_preference_not_attempted" || error.code === "directory_preference_rolled_back")) {
        phase = "notApplied";
      }
    } finally {
      if (phase !== "notSent") void cache.invalidateQueries({ queryKey: [...directoryPreferenceKey, action.account], exact: true });
      if (!signal.aborted) {
        await history.refetch();
        if (!signal.aborted && active.current === request) setDismissal({ ...target, phase });
      }
      if (active.current === request) active.current = null;
    }
  }

  const verified = history.isSuccess && (action?.phase === "verify" || action?.phase === "notApplied" || action?.phase === "notSent") &&
    history.data.confirmedDismissal === action.id;
  const receipt = verified && <p role="status">Fiche masquée de votre historique et de vos recommandations.</p>;
  const uncertain = action?.phase === "verify" && !verified;
  const verifyWithdrawal = <div className="space-y-2">
    <p role="alert">Retrait non confirmé. Vérifiez le résultat avant de réessayer.</p>
    <Button variant="outline" onClick={() => void history.refetch()}>Vérifier le retrait</Button>
    <Button variant="ghost" onClick={() => setDismissal(null)}>Fermer</Button>
  </div>;
  const showLogin = holdingRecovery || (!history.isError && history.data === null);
  return (
    <main className="mx-auto min-h-screen max-w-lg bg-background pb-24">
      <Seo title="Récemment consultés | QMAPS" description="Votre historique privé sur QMAPS."
        canonicalPath="/historique" noindex />
      <header className="border-b border-border bg-card px-4 py-3">
        <Link to={standalone ? "/search" : "/more"} className="inline-flex min-h-10 items-center gap-2 text-sm underline">
          <ArrowLeft aria-hidden size={16} /> {standalone ? "Retour à l’annuaire" : "Retour au menu"}
        </Link>
        <h1 className="font-heading text-xl font-bold">Récemment consultés</h1>
      </header>
      <section className="space-y-4 px-4 py-5" aria-label="Historique des fiches">
        {showLogin ? (
            <>
              <p>Connectez-vous pour retrouver les fiches que vous avez consultées.</p>
              <OwnedLogin onRecoveryFlowChange={setHoldingRecovery} onReady={() => {
                void cache.invalidateQueries({ queryKey: directoryAccountKey });
                void history.refetch();
              }} />
            </>
          ) : history.isPaused ? (
            <p role="status">Hors ligne. Votre historique sera vérifié au retour de la connexion.</p>
          ) : action?.phase === "saving" ? <p role="status">Vérification du retrait…</p>
          : history.isPending || history.isFetching ? <p role="status">Chargement de vos consultations…</p>
          : history.isError && action?.phase === "verify" ? verifyWithdrawal
          : history.isError || history.data.detailsUnavailable ? (
            <>
              {receipt}
              <p role="alert">Impossible de charger vos consultations.</p>
              <Button variant="outline" onClick={() => void history.refetch()}>Réessayer</Button>
            </>
          ) : (
            <>
              {receipt}
              {action?.phase === "notSent" && !verified && <p role="alert">Le retrait n’a pas été envoyé. Vérifiez la fiche avant de réessayer.</p>}
              {action?.phase === "notApplied" && !verified && (
                <p role="alert">Enregistrement indisponible. Réessayez dans quelques instants.</p>
              )}
              {uncertain && verifyWithdrawal}
              {history.data.places.length === 0 ? (
                <div className="space-y-4">
                  <History aria-hidden className="text-muted-foreground" size={24} />
                  <p>Aucune consultation à afficher pour ce compte.</p>
                  <Button asChild variant="outline"><Link to="/search">Explorer l’annuaire</Link></Button>
                </div>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                  {history.data.places.map(place => (
                    <li key={place.id} className="flex flex-wrap items-center pr-2">
                      <Link to={ownedListingUrl(place.id)} state={{ directoryPath: ownedRecentDirectoryUrl }}
                        className="min-w-0 flex-1 px-4 py-3 hover:bg-muted focus-visible:underline">
                        <span className="block break-words font-semibold">{place.name}</span>
                        <span className="block text-sm text-muted-foreground">
                          {place.city}{place.address ? " · " + place.address : ""}
                        </span>
                      </Link>
                      {action?.phase === "confirm" && action.id === place.id ? (
                        <div className="w-full space-y-2 px-4 pb-3">
                          <p className="text-sm">Masquer cette fiche de votre historique et de vos recommandations ?
                            Elle restera accessible dans l’annuaire et ne reviendra pas dans votre historique si vous la consultez à nouveau.</p>
                          <div className="flex flex-wrap gap-2">
                            <Button onClick={() => void confirmDismissal()}>Confirmer le retrait</Button>
                            <Button variant="outline" onClick={() => setDismissal(null)}>Annuler</Button>
                          </div>
                        </div>
                      ) : (
                        <Button variant="ghost" disabled={uncertain} aria-label={`Masquer ${place.name}`}
                          onClick={() => setDismissal({ account: history.data.account, id: place.id, phase: "confirm", selected: place })}>
                          Masquer
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-sm text-muted-foreground">
                Jusqu’à {recentPlaceLimit} fiches récemment consultées, sans celles que vous avez masquées des recommandations.
              </p>
            </>
          )}
      </section>
      {footer}
    </main>
  );
}
