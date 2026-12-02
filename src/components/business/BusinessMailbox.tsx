import { useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type Thread = { business_id: string; merchant_id: string; customer_id: string };
type Attempt = { id: string; body: string; revision: number };
type Receipt = Thread & { id: string; author_id: string; body: string };
const receiptFields = "id,business_id,merchant_id,customer_id,author_id,body";
const accountUnavailable = "Impossible de confirmer le compte actif.";

// The SDK resolves its default bearer asynchronously. Bind the request to the
// session we actually checked so an intervening account change cannot rebind it.
async function mailboxAuthorization(viewer: string, signal: AbortSignal) {
  if (signal.aborted) return null;
  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (signal.aborted || error || session?.user.id !== viewer || !session.access_token) return null;
    return `Bearer ${session.access_token}`;
  } catch {
    return null;
  }
}
const exactReceipt = (row: Receipt | null, attempt: Attempt, thread: Thread, viewer: string) =>
  row?.id === attempt.id && row.author_id === viewer && row.body === attempt.body &&
  row.business_id === thread.business_id && row.merchant_id === thread.merchant_id &&
  row.customer_id === thread.customer_id;

export function MessageThread(props: { thread: Thread; userId: string }) {
  const { thread, userId } = props;
  const scope = JSON.stringify([thread.business_id, thread.merchant_id, thread.customer_id, userId]);
  return <ScopedMessageThread key={scope} {...props} />;
}

function ScopedMessageThread({
  thread,
  userId,
}: {
  thread: Thread;
  userId: string;
}) {
  const cache = useQueryClient();
  const key = [
    "business-mail",
    thread.business_id,
    thread.merchant_id,
    thread.customer_id,
    userId,
  ] as const;
  const [draft, setDraft] = useState("");
  const revision = useRef(0);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<Attempt | null>(null);
  const [retry, setRetry] = useState<Attempt | null>(null);
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const [limit, setLimit] = useState(20);
  const messages = useQuery({
    queryKey: [...key, limit],
    refetchInterval: 20000,
    queryFn: async ({ signal }) => {
      const authorization = await mailboxAuthorization(userId, signal);
      if (!authorization || signal.aborted) throw new Error(accountUnavailable);
      const { data, error } = await supabase
        .from("business_mail")
        .select("id,body,author_id,created_at")
        .match(thread)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit + 1)
        .setHeader("Authorization", authorization).abortSignal(signal);
      if (error) throw error;
      return data;
    },
  });
  async function deliver(verify: boolean) {
    if (request.current || verify !== Boolean(unconfirmed)) return;
    const body = draft.trim();
    if (!verify && (!body || !messages.isSuccess)) return;
    const attempt = unconfirmed ?? (retry?.body === body ? { ...retry, revision: revision.current }
      : { id: crypto.randomUUID(), body, revision: revision.current });
    const active = new AbortController();
    request.current = active;
    setBusy(true);
    setNotice("");
    try {
      const authorization = await mailboxAuthorization(userId, active.signal);
      if (active.signal.aborted) return;
      if (!authorization) {
        setNotice(accountUnavailable);
        return;
      }
      const result = verify
        ? await supabase.from("business_mail").select(receiptFields)
          .match(thread).eq("id", attempt.id).eq("author_id", userId)
          .setHeader("Authorization", authorization).abortSignal(active.signal).maybeSingle()
        : await supabase.from("business_mail").insert({ ...thread, id: attempt.id, body: attempt.body })
          .select(receiptFields).setHeader("Authorization", authorization).abortSignal(active.signal).single();
      if (active.signal.aborted) return;
      if (result.error) throw result.error;
      if (verify && result.data === null) {
        setRetry(attempt);
        setUnconfirmed(null);
        setNotice("Aucun reçu correspondant trouvé. Votre brouillon est conservé.");
        return;
      }
      if (!exactReceipt(result.data, attempt, thread, userId)) throw new Error("Envoi non confirmé");

      setRetry(null);
      setUnconfirmed(null);
      // The receipt belongs to this send and cannot clear edits made while it was in flight.
      if (revision.current === attempt.revision) setDraft("");
      void Promise.allSettled([
        cache.invalidateQueries({ queryKey: key }),
        cache.invalidateQueries({ queryKey: ["business-inbox", userId] }),
      ]);
    } catch {
      if (!active.signal.aborted) {
        setUnconfirmed(attempt);
        if (verify) setNotice("La vérification est indisponible pour le moment.");
      }
    } finally {
      if (!active.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div className="space-y-3">
      {messages.isPending && <p>Chargement…</p>}
      {messages.isError && (
        <Button onClick={() => messages.refetch()}>
          Recharger la conversation
        </Button>
      )}
      {messages.data?.length > limit && (
        <Button variant="link" onClick={() => setLimit(limit + 20)}>
          Messages plus anciens
        </Button>
      )}
      {messages.data
        ?.slice(0, limit)
        .reverse()
        .map((m) => (
          <article key={m.id} className="rounded-xl border p-3">
            <p className="text-xs text-muted-foreground">
              {m.author_id === userId
                ? "Vous"
                : userId === thread.merchant_id
                  ? "Client"
                  : "Commerce"}{" "}
              · {new Date(m.created_at).toLocaleString("fr-CA")}
            </p>
            <p className="whitespace-pre-line break-words">{m.body}</p>
          </article>
        ))}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void deliver(false);
        }}
      >
        <label>
          Votre message
          <Textarea
            required
            maxLength={2000}
            value={draft}
            onChange={(e) => {
              revision.current++;
              setDraft(e.target.value);
            }}
          />
        </label>
        <Button type="submit" disabled={busy || Boolean(unconfirmed) || !draft.trim() || !messages.isSuccess}>
          Envoyer
        </Button>
        {unconfirmed && (
          <div className="space-y-2">
            <p role="alert">Envoi non confirmé. Vérifiez-le avant de renvoyer.</p>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void deliver(true)}>
              Vérifier l’envoi
            </Button>
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
      </form>
    </div>
  );
}

export function BusinessInbox({ businessId }: { businessId?: string }) {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <Threads
      key={user.id + (businessId ?? "")}
      userId={user.id}
      businessId={businessId}
    />
  );
}

function Threads({
  businessId,
  userId,
}: {
  businessId?: string;
  userId: string;
}) {
  const [selected, setSelected] = useState<Thread | null>(null);
  const [limit, setLimit] = useState(20);
  const threads = useQuery({
    queryKey: ["business-inbox", userId, businessId ?? "customer", limit],
    refetchInterval: 20000,
    queryFn: async ({ signal }) => {
      const authorization = await mailboxAuthorization(userId, signal);
      if (!authorization || signal.aborted) throw new Error(accountUnavailable);
      let query = supabase.from("business_mail_threads").select("*");
      query = businessId
        ? query.eq("merchant_id", userId).eq("business_id", businessId)
        : query.eq("customer_id", userId);
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit + 1)
        .setHeader("Authorization", authorization).abortSignal(signal);
      if (error) throw error;
      return data;
    },
  });
  return (
    <section className="space-y-3">
      {selected ? (
        <>
          <Button variant="link" onClick={() => setSelected(null)}>
            Toutes les conversations
          </Button>
          <MessageThread thread={selected} userId={userId} />
        </>
      ) : (
        <>
          {threads.isPending ? (
            <p>Chargement…</p>
          ) : threads.isError ? (
            <Button onClick={() => threads.refetch()}>
              Recharger les conversations
            </Button>
          ) : !threads.data.length ? (
            <p className="text-sm text-muted-foreground">
              Aucune conversation avec{" "}
              {businessId ? "un client" : "un commerce"}.
            </p>
          ) : (
            threads.data.slice(0, limit).map((t) => (
              <button
                className="block w-full rounded-xl border p-3 text-left"
                key={t.id}
                onClick={() =>
                  setSelected({
                    business_id: t.business_id,
                    merchant_id: t.merchant_id,
                    customer_id: t.customer_id,
                  })
                }
              >
                <strong>
                  {businessId ? "Conversation client" : t.business_name}
                </strong>
                <span className="block truncate">{t.body}</span>
                <time className="text-xs">
                  {new Date(t.created_at).toLocaleString("fr-CA")}
                </time>
              </button>
            ))
          )}
          {threads.data?.length > limit && (
            <Button variant="link" onClick={() => setLimit(limit + 20)}>
              Voir plus
            </Button>
          )}
        </>
      )}
    </section>
  );
}

export function AskBusiness({
  businessId,
  merchantId,
}: {
  businessId: string;
  merchantId: string | null;
}) {
  const { user } = useAuth();
  if (!merchantId)
    return <p>Cette fiche n’a pas encore de destinataire pour les messages.</p>;
  if (!user)
    return (
      <Link to="/auth" className="text-primary underline">
        Me connecter pour écrire au commerce
      </Link>
    );
  if (user.id === merchantId)
    return (
      <Link to="/merchant/inbox" className="text-primary underline">
        Ouvrir la boîte de réception du commerce
      </Link>
    );
  return (
    <MessageThread
      key={businessId + merchantId + user.id}
      userId={user.id}
      thread={{
        business_id: businessId,
        merchant_id: merchantId,
        customer_id: user.id,
      }}
    />
  );
}
