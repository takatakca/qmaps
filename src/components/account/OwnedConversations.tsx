import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ownedApiWithDeadline, QmapsRequestError, type QmapsUser } from "@/lib/ownedApi";
import { ownedAccountUrl, ownedConversationUrl, ownedConversationsUrl } from "@/lib/ownedRoutes";
import type { ConversationSummary, MessageRecord, ProfileSummary } from "@/lib/social";

type Participant = Pick<ProfileSummary, "id" | "display_name">;
type Summary = Pick<ConversationSummary, "id" | "updated_at" | "last_message" | "unread_count"> & { participants: Participant[] };
type Message = Pick<MessageRecord, "id" | "sender_id" | "body" | "created_at">;
type Thread = { participants: Participant[]; messages: Message[]; hasOlderMessages: boolean };
type ConversationRead = { thread: Thread } | { conversations: Summary[] };

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const validId = (value: unknown): value is string => typeof value === "string" && value.length === 36 && uuid.test(value);
const validDate = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const nullableText = (value: unknown): value is string | null => value === null || typeof value === "string";
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const date = new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" });
const cannotRead = "Impossible de vérifier cette lecture de la messagerie.";
const reconnect = "Reconnectez-vous au même compte QMAPS pour relire vos conversations.";
const sessionRefused = (error: unknown) => error instanceof QmapsRequestError &&
  (error.status === 401 || error.status === 403 || (error.status === 409 && error.message === "Session modifiée"));

function readParticipants(payload: unknown): Participant[] {
  if (!Array.isArray(payload)) throw new Error(cannotRead);
  const seen = new Set<string>();
  return payload.map((item: unknown) => {
    const row = object(item);
    if (!row || !validId(row.id) || seen.has(row.id) || !nullableText(row.display_name)) {
      throw new Error(cannotRead);
    }
    seen.add(row.id);
    return { id: row.id, display_name: row.display_name };
  });
}

function readList(payload: unknown, viewer: string): Summary[] {
  if (!Array.isArray(payload) || payload.length > 100) throw new Error(cannotRead);
  const seen = new Set<string>();
  return payload.map((item: unknown) => {
    const row = object(item);
    if (!row || !validId(row.id) || seen.has(row.id) || !validDate(row.updated_at) ||
        !nullableText(row.last_message) || typeof row.unread_count !== "number" ||
        !Number.isSafeInteger(row.unread_count) || row.unread_count < 0) throw new Error(cannotRead);
    const participants = readParticipants(row.participants);
    if (participants.some(person => person.id === viewer)) throw new Error(cannotRead);
    seen.add(row.id);
    return { id: row.id, updated_at: row.updated_at, last_message: row.last_message, unread_count: row.unread_count, participants };
  });
}

function readThread(payload: unknown, viewer: string, expectedId: string): Thread {
  const row = object(payload);
  if (!row || object(row.conversation)?.id !== expectedId || !Array.isArray(row.messages) || row.messages.length > 500 ||
      typeof row.hasOlderMessages !== "boolean" || (row.hasOlderMessages && row.messages.length !== 500)) throw new Error(cannotRead);
  const participants = readParticipants(row.participants);
  if (!participants.some(person => person.id === viewer)) throw new Error(cannotRead);
  const seen = new Set<string>();
  const messages = row.messages.map((item: unknown) => {
    const message = object(item);
    if (!message || !validId(message.id) || seen.has(message.id) || message.conversation_id !== expectedId ||
        !validId(message.sender_id) || typeof message.body !== "string" || !validDate(message.created_at)) throw new Error(cannotRead);
    seen.add(message.id);
    return { id: message.id, sender_id: message.sender_id, body: message.body, created_at: message.created_at };
  });
  return { participants, messages, hasOlderMessages: row.hasOlderMessages };
}

function title(people: Participant[]) {
  return people.map(person => person.display_name?.trim() || "Participant QMAPS").join(", ") || "Conversation";
}

export default function OwnedConversations({ viewer, available, threadId }: {
  viewer: string; available: boolean; threadId: string | null;
}) {
  const invalidThread = threadId !== null && !validId(threadId);
  const sessionCheck = useRef<AbortController | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => () => sessionCheck.current?.abort(), []);
  const query = useQuery<ConversationRead>({
    enabled: available && !invalidThread,
    queryKey: ["qmaps-owned-conversations", viewer, threadId],
    networkMode: "always", retry: false, gcTime: 0, refetchOnReconnect: false,
    refetchOnWindowFocus: current => !sessionRefused(current.state.error),
    queryFn: async ({ signal }) => {
      const resource = "me/conversations" + (threadId ? "/" + encodeURIComponent(threadId) : "");
      const data = await ownedApiWithDeadline<unknown>(resource + "?" + new URLSearchParams({ account: viewer }), signal);
      return threadId ? { thread: readThread(data, viewer, threadId) } : { conversations: readList(data, viewer) };
    },
  });
  const blocked = sessionRefused(query.error);
  const notFound = query.error instanceof QmapsRequestError && query.error.status === 404;
  const thread = query.data && "thread" in query.data ? query.data.thread : null;
  const conversations = query.data && "conversations" in query.data ? query.data.conversations : [];
  const backToList = available && threadId !== null;

  async function verify() {
    if (sessionCheck.current) return;
    const check = new AbortController();
    sessionCheck.current = check;
    setVerifying(true);
    setNotice("");
    try {
      const account = await ownedApiWithDeadline<QmapsUser>("me", check.signal);
      if (check.signal.aborted) return;
      if (account?.id === viewer && account.messaging_available === true) await query.refetch();
      else setNotice(reconnect);
    } catch {
      if (!check.signal.aborted) setNotice("Impossible de vérifier votre connexion.");
    } finally {
      sessionCheck.current = null;
      if (!check.signal.aborted) setVerifying(false);
    }
  }

  return <section aria-labelledby="qmaps-conversations" className="space-y-4">
    <h2 id="qmaps-conversations" className="text-2xl font-bold">Mes conversations</h2>
    <Link className="underline" to={backToList ? ownedConversationsUrl : ownedAccountUrl}>
      {backToList ? "Retour aux conversations" : "Retour à mon espace"}
    </Link>
    {!available ? <p>La messagerie QMAPS est indisponible pour ce compte sur ce serveur.</p>
      : invalidThread || (notFound && threadId) ? <p role="alert">Conversation introuvable.</p>
      : query.isFetching || query.isPending ? <p role="status">Lecture de la messagerie…</p>
      : blocked ? <div className="space-y-2">
        <p role="alert">{notice || reconnect}</p>
        <Button type="button" variant="outline" disabled={verifying} onClick={() => void verify()}>Vérifier ma connexion</Button>
      </div> : <>
        <Button type="button" variant="outline" onClick={() => void query.refetch()}>
          {threadId ? "Relire la conversation" : "Relire les conversations"}
        </Button>
        {query.isError ? <p role="alert">{cannotRead}</p> : thread ? <>
          <h3 className="font-semibold">{title(thread.participants.filter(person => person.id !== viewer))}</h3>
          {thread.hasOlderMessages && <p>Les 500 messages les plus récents sont affichés.</p>}
          {thread.messages.length === 0 ? <p>Aucun message dans cette conversation.</p> : <ol className="space-y-3">
            {thread.messages.map(message => <li key={message.id} className="rounded-md border p-3">
              <p className="text-sm text-muted-foreground">{message.sender_id === viewer ? "Vous" :
                thread.participants.find(person => person.id === message.sender_id)?.display_name?.trim() || "Participant QMAPS"}
                {" · "}<time dateTime={message.created_at}>{date.format(new Date(message.created_at))}</time></p>
              <p className="mt-1 whitespace-pre-wrap break-words">{message.body}</p>
            </li>)}
          </ol>}
        </> : <>
          {conversations.length === 100 && <p>Jusqu’à 100 conversations récentes sont affichées.</p>}
          {conversations.length === 0 ? <p>Aucune conversation pour ce compte.</p> : <ul className="space-y-3">
            {conversations.map(conversation => <li key={conversation.id} className="space-y-1 rounded-md border p-3">
              <Link className="font-semibold underline" to={ownedConversationUrl(conversation.id)}>{title(conversation.participants)}</Link>
              {conversation.last_message !== null && <p className="line-clamp-2 break-words">{conversation.last_message}</p>}
              <p className="text-sm text-muted-foreground"><time dateTime={conversation.updated_at}>{date.format(new Date(conversation.updated_at))}</time>
                {conversation.unread_count > 0 && <> · {conversation.unread_count === 1 ? "1 message non lu" : `${conversation.unread_count} messages non lus`}</>}</p>
            </li>)}
          </ul>}
        </>}
      </>}
  </section>;
}
