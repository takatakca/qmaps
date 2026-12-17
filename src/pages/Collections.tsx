import { useEffect, useRef, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import BottomNav from "@/components/BottomNav";
import { Bookmark, Plus, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useCollections, type CollectionAttempt } from "@/hooks/useCollections";
import DirectoryRecommendations from "@/components/recommendations/DirectoryRecommendations";
import { useRecommendedBusinesses } from "@/hooks/useRecommendedBusinesses";
import CollectionContents from "@/components/business/CollectionContents";
import { useToast } from "@/hooks/use-toast";
import Seo from "@/components/Seo";
import { ownedFavoritesUrl } from "@/lib/ownedRoutes";

const Collections = () => {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const collectionId=params.get("collection");
  if (collectionId && loading) return <p role="status" className="p-4">Vérification de la connexion…</p>;
  if (collectionId) return <CollectionContents key={`${collectionId}:${user?.id ?? "visitor"}`} id={collectionId} userId={user?.id} />;
  return <CollectionIndex key={user?.id ?? "visitor"} />;
};

const CollectionIndex = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const { loading, failed, retry, bookmarkCount, bookmarkPreview, customCollections, publicCollections, createCollection, readCreatedCollection } = useCollections();
  const { becauseYouLiked, recommended, loading: recLoading, retryUnavailable } = useRecommendedBusinesses({ limit: 4 });
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftPublic, setDraftPublic] = useState(false);
  const showRecs = !!user && bookmarkCount > 0;
  const recItems = (becauseYouLiked.length > 0 ? becauseYouLiked : recommended).slice(0, 4);

  const [pending, setPending] = useState<{ attempt: CollectionAttempt; canRetry: boolean } | null>(null);
  const work = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const canCreate = !creating && Boolean(draftName.trim()) && (!pending || pending.canRetry);

  const runCollectionAttempt = async (mode: "create" | "read") => {
    if (!user || work.current || (mode === "create" && !canCreate) || (mode === "read" && !pending)) return;
    const attempt = mode === "read" && pending ? pending.attempt : {
      id: pending?.attempt.id ?? crypto.randomUUID(), name: draftName.trim(), isPublic: draftPublic,
    };
    work.current = true;
    setCreating(true);
    try {
      if (mode === "create") await createCollection(attempt);
      else if (!await readCreatedCollection(attempt)) {
        if (mounted.current) setPending({ attempt, canRetry: true });
        return;
      }
      if (!mounted.current) return;
      setPending(null);
      setDraftName("");
      setDraftPublic(false);
    } catch {
      if (!mounted.current) return;
      setPending({ attempt, canRetry: false });
      toast({ title: "Création de la collection non confirmée.", variant: "destructive" });
    } finally {
      work.current = false;
      if (mounted.current) setCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <Seo
        title="Collections de commerces — listes thématiques de Montréal | QMAPS"
        description="Retrouvez vos commerces favoris et partagez vos collections au Québec."
        canonicalPath="/collections"
      />
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center justify-between px-4 py-3">
        <h1 className="font-heading text-xl font-bold text-foreground">Collections</h1>
        {user && <button type="button" onClick={() => void runCollectionAttempt("create")} disabled={!canCreate} className="text-sm font-semibold text-primary disabled:text-muted-foreground">CRÉER</button>}
      </div>

      <section className="space-y-2 border-b border-border px-4 py-4" aria-labelledby="directory-favorites-title">
        <h2 id="directory-favorites-title" className="font-heading text-lg font-bold">Favoris de l’annuaire</h2>
        <p className="text-sm text-muted-foreground">Retrouvez les commerces enregistrés avec votre compte QMAPS.</p>
        <Button asChild variant="outline">
          <Link to={ownedFavoritesUrl}><Bookmark size={16} aria-hidden="true" /> Favoris QMAPS</Link>
        </Button>
      </section>

      {user && (
        <div className="px-4 py-4 border-b border-border space-y-3 bg-card">
          <Input
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="Créer une collection"
            aria-label="Nom de la nouvelle collection"
            disabled={creating || (pending !== null && !pending.canRetry)}
          />
          <div className="flex items-center justify-between rounded-xl border border-border px-3 py-3">
            <div>
              <p className="text-sm font-medium text-foreground">Collection publique</p>
              <p className="text-xs text-muted-foreground">Permettre aux autres utilisateurs de la découvrir</p>
            </div>
            <Switch checked={draftPublic} onCheckedChange={setDraftPublic} aria-label="Rendre la collection publique" disabled={creating || (pending !== null && !pending.canRetry)} />
          </div>
          {pending && <div className="space-y-2">
            <p role="status">{pending.canRetry ? "Aucune collection trouvée pour cette tentative. Vous pouvez corriger la saisie ou réessayer."
              : "La création n’a pas été confirmée. Vérifiez cette collection avant de réessayer."}</p>
            <Button type="button" variant="outline" disabled={creating} onClick={() => void runCollectionAttempt("read")}>
              Vérifier la collection
            </Button>
          </div>}
        </div>
      )}

      <div className="px-4 pt-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-heading text-lg font-bold text-foreground">Mes collections</h2>
          {user && <Link className="text-sm font-semibold text-primary" to="/collections?collection=saved">Mes favoris</Link>}
        </div>

        {!user ? (
          <div className="text-center py-10">
            <Bookmark size={40} className="mx-auto text-muted-foreground mb-3" />
            <p className="text-sm text-muted-foreground mb-4">Pour retrouver vos anciennes collections, connectez-vous.</p>
            <Button asChild variant="outline" className="rounded-full gap-2">
              <Link to="/auth"><LogIn size={16} aria-hidden="true" /> Connexion aux anciennes collections</Link>
            </Button>
          </div>
        ) : failed ? (
          <Button variant="outline" onClick={() => void retry()}>Recharger les collections</Button>
        ) : loading ? (
          <p className="text-center text-muted-foreground py-8">Chargement...</p>
        ) : (
          <div className="flex gap-3 overflow-x-auto scrollbar-hide pb-3">
            {user && (
              <div className="min-w-[160px] flex-shrink-0">
                <div className="relative">
                  <img src={bookmarkPreview || "/placeholder.svg"} alt="Mes favoris" className="w-full h-36 rounded-xl object-cover" />
                  <span className="absolute bottom-2 right-2 bg-card/90 backdrop-blur-sm text-foreground text-xs font-bold px-2 py-1 rounded-lg flex items-center gap-1">
                    <Bookmark size={12} className="fill-current" /> {bookmarkCount}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-foreground mt-2"><Link to="/collections?collection=saved">Mes favoris</Link></h3>
                <p className="text-xs text-muted-foreground">Privé</p>
              </div>
            )}

            {customCollections.map((collection) => (
              <div key={collection.id} className="min-w-[160px] flex-shrink-0">
                <div className="relative">
                  <img src={collection.preview_image || "/placeholder.svg"} alt={collection.name} className="w-full h-36 rounded-xl object-cover" />
                  <span className="absolute bottom-2 right-2 bg-card/90 backdrop-blur-sm text-foreground text-xs font-bold px-2 py-1 rounded-lg flex items-center gap-1">
                    <Bookmark size={12} className="fill-current" /> {collection.items_count}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-foreground mt-2 truncate"><Link to={`/collections?collection=${collection.id}`}>{collection.name}</Link></h3>
                <p className="text-xs text-muted-foreground">{collection.is_public ? "Public" : "Privé"}</p>
              </div>
            ))}

            <button type="button" disabled={!canCreate} onClick={() => void runCollectionAttempt("create")} aria-label="Créer une collection" className="min-w-[160px] flex-shrink-0 flex flex-col items-center justify-center h-36 rounded-xl border-2 border-dashed border-border disabled:opacity-50">
              <Plus size={32} className="text-muted-foreground mb-1" />
              <span className="text-sm font-semibold text-foreground">Créer</span>
            </button>
          </div>
        )}
      </div>

      <div className="h-2 bg-muted" />

      <div className="px-4 pt-4 pb-6">
        <h2 className="font-heading text-lg font-bold text-foreground mb-3">Collections publiques</h2>
        {failed ? (
          <p role="alert">Impossible de charger les collections publiques. <button type="button" className="underline" onClick={() => void retry()}>Réessayer</button></p>
        ) : loading ? <p>Chargement…</p> : publicCollections.length === 0 ? (
          <div className="text-center py-8">
            <p className="text-sm text-muted-foreground">Aucune collection publique à afficher.</p>

          </div>
        ) : (
          <div className="space-y-3">
            {publicCollections.map((collection) => (
              <div key={collection.id} className="flex items-center gap-3 rounded-xl border border-border p-3 bg-card">
                <img src={collection.preview_image || "/placeholder.svg"} alt={collection.name} className="w-16 h-16 rounded-lg object-cover" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate"><Link to={`/collections?collection=${collection.id}`}>{collection.name}</Link></p>
                  <p className="text-xs text-muted-foreground">{collection.items_count} adresses enregistrées</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showRecs && (recItems.length > 0 || recLoading || retryUnavailable) && (
        <div className="px-4 pb-6">
          <DirectoryRecommendations
            title="Vous pourriez aussi aimer"
            subtitle="Inspiré de vos commerces enregistrés"

            items={recItems.map((r) => ({ business: r.business, reasonCodes: r.reasonCodes }))}
            loading={recLoading}
            onRetry={retryUnavailable}
          />
        </div>
      )}

      <BottomNav />
    </div>
  );
};

export default Collections;
