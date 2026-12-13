import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MapPin, DollarSign, Clock, MessageSquare, Mail, Phone, Tag } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import BottomNav from "@/components/BottomNav";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useProjectQuotes, type ProjectQuote, type ProjectQuoteMessage } from "@/hooks/useProjectQuotes";
import type { ProjectRequest } from "@/hooks/useProjectRequests";

interface BusinessLite { id: string; name: string; image_url: string | null; }

const contactLabels: Record<string, { label: string; icon: typeof MessageSquare }> = {
  in_app: { label: "Messagerie QMAPS", icon: MessageSquare },
  phone: { label: "Téléphone", icon: Phone },
  email: { label: "Courriel", icon: Mail },
};

const ProjectDetail = () => {
  const { id } = useParams<{ id: string }>();
  const { user, loading } = useAuth();
  if (loading) return <ProjectReadStatus />;
  return <ProjectRecord key={JSON.stringify([user?.id ?? null, id ?? null])} id={id} viewer={user?.id} />;
};

function ProjectReadStatus() {
  return <div className="min-h-screen bg-background flex items-center justify-center">
    <p role="status" className="text-muted-foreground text-sm">Chargement du projet…</p>
  </div>;
}

const discussionKey = (viewer: string | undefined, quoteId: string | null) =>
  ["classic-project-quote-thread", viewer, quoteId] as const;
const discussionLoadError = "Impossible de charger la discussion.";
type PendingReply = { id: string; body: string; canRetry: boolean };

function ProjectRecord({ id, viewer }: { id?: string; viewer?: string }) {
  const { toast } = useToast();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const project = useQuery({
    queryKey: ["classic-project-detail", viewer ?? null, id],
    enabled: Boolean(id),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (!id) return null;
      const { data, error } = await supabase.from("project_requests").select("*")
        .eq("id", id).abortSignal(signal).maybeSingle();
      if (error) throw error;
      if (data && data.id !== id) throw new Error("Projet non confirmé");
      return data as ProjectRequest | null;
    },
  });
  const request = !project.isError ? project.data : null;
  const [categoryName, setCategoryName] = useState<string | null>(null);
  const [businesses, setBusinesses] = useState<Record<string, BusinessLite>>({});
  const { quotes, loading, error: quotesError, refresh, sendQuoteMessage, readQuoteMessage, fetchQuoteMessages } = useProjectQuotes(request?.id);
  const [openQuoteId, setOpenQuoteId] = useState<string | null>(null);
  const selectedQuoteId = !loading && !quotesError && quotes.some(quote => quote.id === openQuoteId) ? openQuoteId : null;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pendingReplies, setPendingReplies] = useState<Record<string, PendingReply | undefined>>({});
  const inFlight = useRef(new Set<string>());
  const replyScope = useRef<AbortController | null>(null);
  const [sendingQuotes, setSendingQuotes] = useState<Record<string, boolean>>({});
  const thread = useQuery({
    queryKey: discussionKey(viewer, selectedQuoteId),
    enabled: Boolean(viewer && selectedQuoteId),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { data, error } = await fetchQuoteMessages(selectedQuoteId!, signal);
      if (error || data.some(message => message.quote_id !== selectedQuoteId)) throw new Error(discussionLoadError);
      return data;
    },
  });

  useEffect(() => {
    const controller = new AbortController();
    replyScope.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!request?.category_id) {
      setCategoryName(null);
      return;
    }
    supabase
      .from("categories")
      .select("name")
      .eq("id", request.category_id)
      .maybeSingle()
      .then(({ data }) => setCategoryName((data as { name: string } | null)?.name ?? null));
  }, [request?.category_id]);

  useEffect(() => {
    if (quotes.length === 0) {
      setBusinesses({});
      return;
    }
    const ids = Array.from(new Set(quotes.map(q => q.business_id)));
    supabase.from("businesses").select("id, name, image_url").in("id", ids).then(({ data }) => {
      const map: Record<string, BusinessLite> = {};
      (data ?? []).forEach((b: BusinessLite) => { map[b.id] = b; });
      setBusinesses(map);
    });
  }, [quotes]);

  const openThread = (quoteId: string) => {
    setOpenQuoteId(current => current === quoteId ? null : quoteId);
  };

  const submitReply = async (quoteId: string, verify: boolean) => {
    const pending = pendingReplies[quoteId];
    const body = pending?.body ?? (drafts[quoteId] ?? "").trim();
    const signal = replyScope.current?.signal;
    if (!viewer || !signal || signal.aborted || selectedQuoteId !== quoteId || !body || inFlight.current.has(quoteId)) return;
    if (verify && !pending) return;
    if (!verify && (!thread.isSuccess || thread.isFetching || (pending && !pending.canRetry))) return;
    const attempt = pending ?? { id: crypto.randomUUID(), body, canRetry: false };
    inFlight.current.add(quoteId);
    setSendingQuotes(current => ({ ...current, [quoteId]: true }));
    try {
      const { data, error, status } = verify
        ? await readQuoteMessage(quoteId, attempt.id, signal)
        : await sendQuoteMessage(quoteId, attempt.id, body, signal);
      if (signal.aborted) return;
      if (!verify && !pending && status >= 400 && status < 500 && error &&
          (/^2[23]/.test(error.code) || error.code === "42501")) {
        toast({ title: "Erreur", description: error.message, variant: "destructive" });
        return;
      }
      if (error || status !== (verify ? 200 : 201) || !Array.isArray(data)) throw new Error("Envoi non confirmé");
      if (verify && data.length === 0) {
        setPendingReplies(current => ({ ...current, [quoteId]: { ...attempt, canRetry: true } }));
        return;
      }
      const row = data.length === 1 ? data[0] : null;
      if (row?.id !== attempt.id || row.quote_id !== quoteId || row.sender_user_id !== viewer || row.body !== body) {
        throw new Error("Envoi non confirmé");
      }
      setPendingReplies(current => ({ ...current, [quoteId]: undefined }));
      setDrafts(current => current[quoteId]?.trim() === body ? { ...current, [quoteId]: "" } : current);
      void cache.invalidateQueries({ queryKey: discussionKey(viewer, quoteId), exact: true });
    } catch {
      if (!signal.aborted) setPendingReplies(current => ({ ...current, [quoteId]: { ...attempt, canRetry: false } }));
    } finally {
      inFlight.current.delete(quoteId);
      if (!signal.aborted) setSendingQuotes(current => ({ ...current, [quoteId]: false }));
    }
  };

  if (id && (project.isPending || (project.isError && project.isFetching))) return <ProjectReadStatus />;

  if (!request) {
    const failed = project.isError;
    return (
      <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto px-4 pt-6">
        <button type="button" aria-label="Retour" onClick={() => navigate(-1)} className="w-9 h-9 rounded-full bg-card border border-border flex items-center justify-center mb-3">
          <ArrowLeft size={18} aria-hidden />
        </button>
        <h1 className="font-heading text-lg font-bold text-foreground">{failed ? "Impossible de charger le projet" : "Projet introuvable"}</h1>
        <p className="text-sm text-muted-foreground mt-2" role={failed ? "alert" : undefined}>
          {failed ? "La lecture a échoué. Vous pouvez réessayer." : "Ce projet n’existe pas ou vous n’y avez pas accès."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {failed && <Button type="button" variant="outline" onClick={() => void project.refetch({ cancelRefetch: false })}>Réessayer la lecture du projet</Button>}
          <Button type="button" onClick={() => navigate("/projects")}>Retour aux projets</Button>
        </div>
      </div>
    );
  }

  const contact = contactLabels[request.preferred_contact_method] ?? contactLabels.in_app;
  const ContactIcon = contact.icon;

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="px-4 pt-4">
        <button onClick={() => navigate(-1)} className="w-9 h-9 rounded-full bg-card border border-border flex items-center justify-center mb-3">
          <ArrowLeft size={18} />
        </button>

        <div className="flex items-start justify-between gap-3 mb-2">
          <h1 className="font-heading text-xl font-bold text-foreground flex-1">{request.title}</h1>
          <Badge variant="secondary" className="capitalize">{request.status}</Badge>
        </div>

        {categoryName && (
          <Badge variant="outline" className="text-[10px] mb-3 gap-1">
            <Tag size={10} /> {categoryName}
          </Badge>
        )}

        {request.description && <p className="text-sm text-muted-foreground mb-4">{request.description}</p>}

        <div className="grid grid-cols-2 gap-2 mb-5">
          {(request.city || request.postal_code) && (
            <Card className="p-3 flex items-center gap-2">
              <MapPin size={14} className="text-muted-foreground shrink-0" />
              <span className="text-xs text-foreground truncate">
                {[request.city, request.postal_code].filter(Boolean).join(" · ")}
              </span>
            </Card>
          )}
          {(request.budget_min || request.budget_max) && (
            <Card className="p-3 flex items-center gap-2">
              <DollarSign size={14} className="text-muted-foreground shrink-0" />
              <span className="text-xs text-foreground">
                {request.budget_min ?? "?"}–{request.budget_max ?? "?"} $
              </span>
            </Card>
          )}
          <Card className="p-3 flex items-center gap-2">
            <Clock size={14} className="text-muted-foreground shrink-0" />
            <span className="text-xs text-foreground capitalize">{request.urgency.replace(/_/g, " ")}</span>
          </Card>
          <Card className="p-3 flex items-center gap-2">
            <ContactIcon size={14} className="text-muted-foreground shrink-0" />
            <span className="text-xs text-foreground truncate">{contact.label}</span>
          </Card>
        </div>

        <h2 className="font-heading text-base font-bold text-foreground mb-2">
          Devis reçus {quotes.length > 0 && <span className="text-muted-foreground">({quotes.length})</span>}
        </h2>

        {loading ? (
          <p className="text-sm text-muted-foreground">Chargement...</p>
        ) : quotesError ? (
          <div className="space-y-2">
            <p role="alert">{quotesError}</p>
            <Button type="button" variant="outline" onClick={() => void refresh()}>Relire les devis</Button>
          </div>
        ) : quotes.length === 0 ? (
          <Card className="p-6 text-center">
            <p className="text-sm text-muted-foreground">Aucun devis pour le moment.</p>
            <p className="text-xs text-muted-foreground mt-1">
              Les pros qui correspondent à votre demande pourront vous écrire ici.
            </p>
          </Card>
        ) : (
          <div className="space-y-2">
            {quotes.map(q => (
              <QuoteCard
                key={q.id}
                quote={q}
                business={businesses[q.business_id]}
                currentUserId={viewer}
                onOpenThread={() => openThread(q.id)}
                expanded={selectedQuoteId === q.id}
                thread={selectedQuoteId === q.id ? thread.data ?? [] : []}
                discussionState={thread.isFetching || thread.isPending ? "loading" : thread.isError ? "error" : "ready"}
                onRetryThread={() => void thread.refetch({ cancelRefetch: false })}
                reply={drafts[q.id] ?? ""}
                onReplyChange={value => setDrafts(current => ({ ...current, [q.id]: value }))}
                onSendReply={() => void submitReply(q.id, false)}
                onVerifyReply={() => void submitReply(q.id, true)}
                pendingReply={pendingReplies[q.id]}
                sending={Boolean(sendingQuotes[q.id])}
              />
            ))}
          </div>
        )}
      </div>
      <BottomNav />
    </div>
  );
}

interface QuoteCardProps {
  quote: ProjectQuote;
  business?: BusinessLite;
  currentUserId?: string;
  onOpenThread: () => void;
  expanded: boolean;
  thread: ProjectQuoteMessage[];
  discussionState: "loading" | "error" | "ready";
  onRetryThread: () => void;
  reply: string;
  onReplyChange: (v: string) => void;
  onSendReply: () => void;
  onVerifyReply: () => void;
  pendingReply?: PendingReply;
  sending: boolean;
}

const QuoteCard = ({ quote, business, currentUserId, onOpenThread, expanded, thread, discussionState, onRetryThread, reply, onReplyChange, onSendReply, onVerifyReply, pendingReply, sending }: QuoteCardProps) => (
  <Card className="p-3">
    <div className="flex items-start gap-3">
      <div className="w-10 h-10 rounded-lg bg-muted overflow-hidden shrink-0">
        {business?.image_url && <img src={business.image_url} alt="" className="w-full h-full object-cover" />}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-foreground truncate">{business?.name ?? "Entreprise"}</p>
        {(quote.quoted_price_min || quote.quoted_price_max) && (
          <p className="text-xs text-primary font-medium">
            {quote.quoted_price_min ?? "?"}–{quote.quoted_price_max ?? "?"} $
          </p>
        )}
        {quote.message && <p className="text-xs text-muted-foreground mt-1">{quote.message}</p>}
        <button
          onClick={onOpenThread}
          className="text-xs text-primary mt-2 inline-flex items-center gap-1"
        >
          <MessageSquare size={12} /> {expanded ? "Masquer" : "Discussion"}
        </button>

        {expanded && (
          <div className="mt-3 border-t border-border pt-3 space-y-2">
            {discussionState === "loading" ? (
              <p role="status" className="text-xs text-muted-foreground">Chargement de la discussion…</p>
            ) : discussionState === "error" ? (
              <div className="space-y-2">
                <p role="alert" className="text-xs">{discussionLoadError}</p>
                <Button type="button" size="sm" variant="outline" onClick={onRetryThread}>Réessayer la discussion</Button>
              </div>
            ) : thread.length === 0 ? (
              <p className="text-xs text-muted-foreground">Aucun message. Démarrez la conversation.</p>
            ) : (
              thread.map(m => {
                const mine = m.sender_user_id === currentUserId;
                return (
                  <div
                    key={m.id}
                    className={`text-xs rounded-lg p-2 max-w-[85%] ${
                      mine
                        ? "bg-primary text-primary-foreground ml-auto"
                        : "bg-muted/60 text-foreground"
                    }`}
                  >
                    {m.body}
                  </div>
                );
              })
            )}
            {pendingReply && (
              <div className="space-y-2">
                <p role="alert" className="text-xs text-muted-foreground">{pendingReply.canRetry
                  ? "Aucun message correspondant trouvé. Vous pouvez renvoyer le même message."
                  : "Envoi non confirmé. Vérifiez si le message a été reçu."}</p>
                <Button type="button" size="sm" variant="outline" disabled={sending} onClick={onVerifyReply}>Vérifier l’envoi</Button>
              </div>
            )}
            <div className="flex gap-2 mt-2">
              <Textarea
                value={reply}
                onChange={e => onReplyChange(e.target.value)}
                rows={2}
                placeholder="Votre message..."
                className="text-xs"
                maxLength={1000}
                disabled={sending || !!pendingReply}
              />
              <Button size="sm" onClick={onSendReply} disabled={discussionState !== "ready" || !currentUserId || !reply.trim() || sending || (pendingReply && !pendingReply.canRetry)}>
                {sending ? "..." : pendingReply?.canRetry ? "Renvoyer" : "Envoyer"}
              </Button>
            </div>
          </div>
        )}
      </div>
      <Badge variant="secondary" className="text-[10px] shrink-0 capitalize">{quote.status}</Badge>
    </div>
  </Card>
);

export default ProjectDetail;
