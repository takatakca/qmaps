import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, History } from "lucide-react";
import { Link } from "react-router-dom";
import OwnedLogin from "@/components/account/OwnedLogin";
import Seo from "@/components/Seo";
import { Button } from "@/components/ui/button";
import { directoryAccountKey } from "@/hooks/useDirectoryAccount";
import { ownedListingUrl, ownedRecentDirectoryUrl } from "@/lib/ownedRoutes";
import { recentDirectory, recentPlaceLimit } from "@/lib/recentDirectory";
import { withOwnedRequestDeadline } from "@/lib/ownedApi";

export default function RecentDirectory({ standalone = false, footer }: { standalone?: boolean; footer?: ReactNode }) {
  const cache = useQueryClient();
  const [holdingRecovery, setHoldingRecovery] = useState(false);
  const history = useQuery({
    queryKey: ["qmaps-recent-directory"],
    queryFn: ({ signal }) => withOwnedRequestDeadline(signal, recentDirectory),
    retry: false,
    refetchOnMount: "always",
    // A successful registration/recovery changes the cookie before its one-time
    // receipt is acknowledged. Do not replace the form on focus or reconnect.
    refetchOnWindowFocus: holdingRecovery ? false : "always",
    refetchOnReconnect: !holdingRecovery,
    gcTime: 0,
  });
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
          ) : history.isPending || history.isFetching ? <p role="status">Chargement de vos consultations…</p>
          : history.isError ? (
            <>
              <p role="alert">Impossible de charger vos consultations.</p>
              <Button variant="outline" onClick={() => void history.refetch()}>Réessayer</Button>
            </>
          ) : (
            <>
              {history.data.places.length === 0 ? (
                <div className="space-y-4">
                  <History aria-hidden className="text-muted-foreground" size={24} />
                  <p>Aucune consultation à afficher pour ce compte.</p>
                  <Button asChild variant="outline"><Link to="/search">Explorer l’annuaire</Link></Button>
                </div>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                  {history.data.places.map(place => (
                    <li key={place.id}>
                      <Link to={ownedListingUrl(place.id)} state={{ directoryPath: ownedRecentDirectoryUrl }}
                        className="block px-4 py-3 hover:bg-muted focus-visible:underline">
                        <span className="block break-words font-semibold">{place.name}</span>
                        <span className="block text-sm text-muted-foreground">
                          {place.city}{place.address ? " · " + place.address : ""}
                        </span>
                      </Link>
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
