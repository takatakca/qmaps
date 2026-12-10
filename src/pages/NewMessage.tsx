import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import BottomNav from "@/components/BottomNav";
import OwnedMessagingLogin from "@/components/account/OwnedMessagingLogin";
import { useOwnedAccount } from "@/hooks/useOwnedAccount";
import { useConversations } from "@/hooks/useConversations";
import { ownedApi } from "@/lib/ownedApi";
import { initialsFromName } from "@/lib/social";

type Profile = { id: string; display_name: string | null; avatar_url?: string | null };
type RecipientQuery = { term: string };
type Result = { search: RecipientQuery; profiles: Profile[] | null };

function RecipientSearch({ viewerId }: { viewerId: string }) {
  const navigate = useNavigate();
  const { createConversation } = useConversations();
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState<RecipientQuery>({ term: "" });
  const [result, setResult] = useState<Result | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [writeError, setWriteError] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    const term = search.term.trim();
    if (term.length < 2) {
      setResult({ search, profiles: [] });
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const params = new URLSearchParams({ account: viewerId, q: search.term });
        const profiles = await ownedApi<Profile[]>(
          "me/message-recipients?" + params, "GET", undefined, controller.signal,
        );
        if (controller.signal.aborted) return;
        if (!Array.isArray(profiles) || profiles.some(row =>
          !row || typeof row.id !== "string" || row.id === viewerId ||
          (row.display_name !== null && typeof row.display_name !== "string")
        )) {
          setResult({ search, profiles: null });
          return;
        }
        setResult({ search, profiles });
      } catch {
        if (!controller.signal.aborted) setResult({ search, profiles: null });
      }
    })();
    return () => controller.abort();
  }, [search, viewerId]);

  const current = result?.search === search ? result : null;

  const searchRecipients = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current) return;
    setWriteError(false);
    setSearch({ term: draft.trim() });
  };

  const openConversation = async (targetId: string) => {
    if (inFlight.current || !current?.profiles?.some(profile => profile.id === targetId)) return;
    inFlight.current = true;
    setStartingId(targetId);
    setWriteError(false);
    try {
      const id = await createConversation(targetId);
      if (typeof id !== "string" || !id.trim()) throw new Error("Fil non confirmé");
      if (active.current) navigate("/messages/" + encodeURIComponent(id));
    } catch {
      if (active.current) setWriteError(true);
    } finally {
      inFlight.current = false;
      if (active.current) setStartingId(null);
    }
  };

  return (
    <>
      <form onSubmit={searchRecipients} className="px-4 py-4 border-b border-border space-y-2">
        <label htmlFor="message-recipient" className="text-sm font-medium">Destinataire</label>
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input id="message-recipient" value={draft} onChange={(e) => setDraft(e.target.value)}
              disabled={startingId !== null} maxLength={100} placeholder="Rechercher un utilisateur" className="pl-9" />
          </div>
          <Button type="submit" disabled={startingId !== null}>Rechercher</Button>
        </div>
      </form>
      {writeError && (
        <p role="alert" className="px-4 py-3 text-destructive">Impossible de confirmer l’ouverture de cette conversation.</p>
      )}
      {!current ? (
        <p role="status" className="px-4 py-4">Recherche des destinataires…</p>
      ) : search.term.trim().length < 2 ? (
        <p className="px-4 py-4 text-muted-foreground">Saisissez au moins deux caractères pour rechercher un destinataire.</p>
      ) : current.profiles === null ? (
        <div className="px-4 py-4 space-y-2">
          <p role="alert">Impossible de rechercher des destinataires.</p>
          <Button type="button" variant="outline" onClick={() => setSearch({ term: search.term })}>
            Réessayer la recherche
          </Button>
        </div>
      ) : current.profiles.length === 0 ? (
        <p className="px-4 py-4 text-muted-foreground">Aucun destinataire trouvé.</p>
      ) : (
        <ul className="divide-y divide-border">
          {current.profiles.map(profile => (
            <li key={profile.id}>
              <button type="button" disabled={startingId !== null} onClick={() => void openConversation(profile.id)}
                className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-accent/30 transition-colors disabled:opacity-60">
                <span className="w-12 h-12 rounded-full bg-muted flex items-center justify-center text-sm font-semibold text-muted-foreground" aria-hidden="true">
                  {initialsFromName(profile.display_name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground truncate">{profile.display_name || "Utilisateur"}</span>
                  {startingId === profile.id && <span className="block text-xs text-muted-foreground">Ouverture…</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function NewMessage() {
  const { user, loading, refresh } = useOwnedAccount();
  return (
    <main className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center gap-3 px-4 py-3">
        <Link to="/messages" aria-label="Retour aux messages"><ArrowLeft size={22} className="text-foreground" /></Link>
        <h1 className="font-heading text-lg font-bold text-foreground">Nouveau message</h1>
      </div>
      {loading ? <p role="status" className="px-4 py-4">Vérification de la connexion…</p> :
        user ? <RecipientSearch key={user.id} viewerId={user.id} /> : (
          <div className="px-4 py-8">
            <OwnedMessagingLogin onReady={() => { void refresh(); }} />
          </div>
        )}
      <BottomNav />
    </main>
  );
}
