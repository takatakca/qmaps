import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Send } from "lucide-react";
import BottomNav from "@/components/BottomNav";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOwnedAccount } from "@/hooks/useOwnedAccount";
import OwnedMessagingLogin from "@/components/account/OwnedMessagingLogin";
import { useConversationThread } from "@/hooks/useConversations";
import { formatRelativeTime, initialsFromName } from "@/lib/social";

function ThreadHeader({ title }: { title: string }) {
  return <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center gap-3 px-4 py-3">
    <Link to="/messages" aria-label="Retour aux messages"><ArrowLeft size={22} className="text-foreground" /></Link>
    <div>
      <h1 className="font-heading text-lg font-bold text-foreground">{title}</h1>
      <p className="text-xs text-muted-foreground">Messagerie QMaps</p>
    </div>
  </div>;
}

function ConfirmedThread({ conversationId, viewerId }: { conversationId: string; viewerId: string }) {
  const { messages, participants, hasOlderMessages, status, sendMessage, verifyMessage, reload } = useConversationThread(conversationId, viewerId);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [notice, setNotice] = useState("");
  const inFlight = useRef(false);
  const requestId = useRef<string | null>(null);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const title = participants.filter(participant => participant.id !== viewerId)
    .map(participant => participant.display_name || "Utilisateur").join(", ") || "Conversation";

  const submit = async (verifyOnly: boolean) => {
    const body = draft.trim();
    if (inFlight.current || !body || status !== "ready" || verifyOnly !== unconfirmed) return;
    inFlight.current = true;
    setBusy(true);
    setNotice("");
    try {
      if (!requestId.current) requestId.current = crypto.randomUUID();
      const id = requestId.current;
      let confirmed = true;
      if (verifyOnly) confirmed = await verifyMessage(id, body);
      else await sendMessage(id, body);
      if (!active.current) return;
      setUnconfirmed(false);
      if (confirmed) {
        requestId.current = null;
        setDraft("");
      } else {
        setNotice("Aucun reçu correspondant trouvé. Votre brouillon est conservé.");
      }
    } catch {
      if (active.current) {
        setUnconfirmed(true);
        if (verifyOnly) setNotice("La vérification est indisponible pour le moment.");
      }
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  };
  return (
    <div className="min-h-screen bg-background pb-24 max-w-lg mx-auto">
      <ThreadHeader title={title} />
      <div className="px-4 py-4 space-y-3">
        {status === "ready" && hasOlderMessages && (
          <p role="note" className="text-xs text-muted-foreground text-center">Affichage des 500 messages les plus récents. Les messages plus anciens ne sont pas chargés dans cet écran.</p>
        )}
        {status === "loading" ? (
          <p role="status" className="text-sm text-muted-foreground text-center py-10">Chargement…</p>
        ) : status === "failed" ? (
          <div className="space-y-2">
            <p role="alert">Impossible de charger cette conversation.</p>
            <Button type="button" variant="outline" onClick={reload}>Relire la conversation</Button>
          </div>
        ) : messages.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-10">Aucun message pour l'instant.</p>
        ) : (
          messages.map((message) => {
            const mine = message.sender_id === viewerId;
            const sender = participants.find((participant) => participant.id === message.sender_id);
            return (
              <div key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] ${mine ? "items-end" : "items-start"} flex flex-col gap-1`}>
                  {!mine && (
                    <div className="flex items-center gap-2 px-1">
                      <div className="w-6 h-6 rounded-full bg-muted flex items-center justify-center text-[10px] font-semibold text-muted-foreground">
                        {initialsFromName(sender?.display_name)}
                      </div>
                      <span className="text-xs text-muted-foreground">{sender?.display_name || "Utilisateur"}</span>
                    </div>
                  )}
                  <div className={`rounded-2xl px-4 py-2.5 text-sm ${mine ? "bg-primary text-primary-foreground" : "bg-card border border-border text-foreground"}`}>
                    {message.body}
                  </div>
                  <span className="text-[10px] text-muted-foreground px-1">{formatRelativeTime(message.created_at)}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {status === "ready" && (
        <form onSubmit={(event: FormEvent) => { event.preventDefault(); void submit(false); }}
          className="fixed bottom-16 left-0 right-0 z-20 max-w-lg mx-auto bg-background border-t border-border px-4 py-3 space-y-2">
          {unconfirmed && (
            <div className="space-y-2">
              <p role="alert" className="text-destructive">Envoi non confirmé. Vérifiez-le avant de renvoyer.</p>
              <Button type="button" variant="outline" disabled={busy} onClick={() => void submit(true)}>Vérifier l’envoi</Button>
            </div>
          )}
          {notice && <p role="status" className="text-muted-foreground">{notice}</p>}
          <div className="flex items-center gap-2">
            <Input value={draft} maxLength={4000} disabled={busy || unconfirmed}
              onChange={e => setDraft(e.target.value)} placeholder="Écrire un message" aria-label="Votre message" />
            <Button type="submit" size="icon" className="rounded-full" aria-label="Envoyer le message" disabled={busy || unconfirmed || !draft.trim()}>
              <Send size={16} />
            </Button>
          </div>
        </form>
      )}

      <BottomNav />
    </div>
  );
}

export default function Conversation() {
  const { id } = useParams();
  const { user, loading, refresh } = useOwnedAccount();
  if (loading) return <div className="min-h-screen bg-background pb-24 max-w-lg mx-auto">
    <ThreadHeader title="Conversation" />
    <p role="status" className="p-4">Vérification de la connexion…</p>
    <BottomNav />
  </div>;
  if (!user) return <div className="min-h-screen bg-background pb-24 max-w-lg mx-auto">
    <ThreadHeader title="Conversation" />
    <div className="p-4"><OwnedMessagingLogin onReady={() => { void refresh(); }} /></div>
    <BottomNav />
  </div>;
  if (id) return <ConfirmedThread key={user.id + ":" + id} conversationId={id} viewerId={user.id} />;
  return <div className="min-h-screen bg-background pb-24 max-w-lg mx-auto">
    <ThreadHeader title="Conversation" />
    <div className="p-4 space-y-2">
      <p>Conversation introuvable.</p>
      <Button asChild variant="outline"><Link to="/messages">Retour aux messages</Link></Button>
    </div>
    <BottomNav />
  </div>;
}
