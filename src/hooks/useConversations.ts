import { useCallback, useEffect, useRef, useState } from "react";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import { useOwnedAccount } from "@/hooks/useOwnedAccount";
import type { ConversationSummary, MessageRecord, ProfileSummary } from "@/lib/social";

type ConversationListState = {
  accountId: string;
  status: "loading" | "failed" | "ready";
  conversations: ConversationSummary[];
};

const accountQuery = (id: string) => "account=" + encodeURIComponent(id);
type MessageReceiptScope = { accountId: string; conversationId: string };

export const useConversations = () => {
  const { user, loading: authLoading } = useOwnedAccount();
  const accountId = authLoading ? null : user?.id ?? null;
  const activeAccountId = useRef(accountId);
  activeAccountId.current = accountId;
  const request = useRef<AbortController | null>(null);
  const [result, setResult] = useState<ConversationListState | null>(null);

  const refresh = useCallback(async () => {
    if (!accountId || activeAccountId.current !== accountId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const signal = controller.signal;
    const current = () => !signal.aborted && request.current === controller && activeAccountId.current === accountId;
    setResult(current => current?.accountId === accountId && current.status === "ready"
      ? current : { accountId, status: "loading", conversations: [] });
    try {
      const rows = await ownedApi<ConversationSummary[]>(
        "me/conversations?" + accountQuery(accountId), "GET", undefined, signal,
      );
      if (!current()) return;
      if (!Array.isArray(rows) || rows.some(row =>
        !row || typeof row.id !== "string" || !Array.isArray(row.participants) ||
        !Number.isSafeInteger(row.unread_count) || row.unread_count < 0 ||
        row.participants.some(person => !person || typeof person.id !== "string" || person.id === accountId)
      )) throw new Error("Conversations non confirmées");
      setResult({ accountId, status: "ready", conversations: rows });
    } catch {
      if (current()) setResult({ accountId, status: "failed", conversations: [] });
    }
  }, [accountId]);

  const createConversation = useCallback(async (participantId: string) => {
    if (!user || !participantId || participantId === user.id) throw new Error("Destinataire invalide");
    const requestId = crypto.randomUUID();
    const response = await ownedApi<{ id: string }>(
      "me/conversations?" + accountQuery(user.id), "POST", { participantId, requestId },
    );
    if (!response || typeof response.id !== "string") throw new Error("Conversation non confirmée");
    await refresh();
    window.dispatchEvent(new CustomEvent("qmaps:messages-updated"));
    return response.id;
  }, [refresh, user]);

  useEffect(() => {
    const update = () => { void refresh(); };
    void refresh();
    const interval = window.setInterval(update, 30_000);
    window.addEventListener("focus", update);
    window.addEventListener("qmaps:messages-updated", update);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", update);
      window.removeEventListener("qmaps:messages-updated", update);
      request.current?.abort();
    };
  }, [refresh]);

  const current = accountId && result?.accountId === accountId ? result : null;
  return {
    user,
    authLoading,
    conversations: current?.status === "ready" ? current.conversations : [],
    loading: authLoading || Boolean(accountId && (!current || current.status === "loading")),
    error: current?.status === "failed",
    refresh,
    createConversation,
  };
};

export const useConversationThread = (conversationId: string, viewerId: string) => {
  const { user, loading: authLoading } = useOwnedAccount();
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [participants, setParticipants] = useState<ProfileSummary[]>([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [status, setStatus] = useState<"loading" | "failed" | "ready">("loading");
  const [retry, setRetry] = useState(0);
  const scope = useRef<AbortController | null>(null);
  const readMarked = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => {
      controller.abort();
      scope.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const accountId = user?.id;
    if (authLoading || !accountId || accountId !== viewerId) {
      setMessages([]);
      setParticipants([]);
      setHasOlderMessages(false);
      setStatus(authLoading ? "loading" : "failed");
      return () => controller.abort();
    }
    setStatus("loading");
    void (async () => {
      try {
        const result = await ownedApi<{
          conversation: { id: string; created_at: string; updated_at: string };
          participants: ProfileSummary[];
          messages: MessageRecord[];
          hasOlderMessages: boolean;
        }>(
          "me/conversations/" + encodeURIComponent(conversationId) + "?" + accountQuery(viewerId),
          "GET", undefined, signal,
        );
        if (signal.aborted) return;
        if (!result || result.conversation?.id !== conversationId ||
            !Array.isArray(result.participants) || !result.participants.some(row => row.id === viewerId) ||
            !Array.isArray(result.messages) || result.messages.some(row => row.conversation_id !== conversationId) ||
            typeof result.hasOlderMessages !== "boolean") {
          throw new Error("Fil non confirmé");
        }
        setParticipants(result.participants);
        setMessages(result.messages);
        setHasOlderMessages(result.hasOlderMessages);
        setStatus("ready");
        if (!readMarked.current && result.messages.some(row => !row.is_read && row.sender_id !== viewerId)) {
          readMarked.current = true;
          void ownedApi<{ updatedCount: number }>(
            "me/conversations/" + encodeURIComponent(conversationId) + "/read?" + accountQuery(viewerId),
            "POST", {}, signal,
          ).then(() => window.dispatchEvent(new CustomEvent("qmaps:messages-updated"))).catch(() => {
            // The message thread remains readable; a later visit can confirm read state.
          });
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof QmapsRequestError && error.status === 404) {
          setMessages([]);
          setParticipants([]);
          setHasOlderMessages(false);
        }
        setStatus("failed");
      }
    })();
    return () => controller.abort();
  }, [conversationId, retry, user?.id, authLoading, viewerId]);

  useEffect(() => {
    const refresh = () => setRetry(value => value + 1);
    const refreshOnMessagesUpdated = (event: Event) => {
      const receipt = (event as CustomEvent<MessageReceiptScope | undefined>).detail;
      // Counts and lists still refresh, but this thread already has the exact
      // receipt. Its own event must not replace it with an older snapshot.
      if (receipt?.accountId === viewerId && receipt.conversationId === conversationId) return;
      refresh();
    };
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("qmaps:messages-updated", refreshOnMessagesUpdated);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("qmaps:messages-updated", refreshOnMessagesUpdated);
    };
  }, [conversationId, viewerId]);

  const checkResult = (row: MessageRecord, id: string, body: string, allowMissing: boolean) => {
    if (!row && allowMissing) return false;
    if (!row || row.id !== id || row.conversation_id !== conversationId || row.sender_id !== viewerId || row.body !== body)
      throw new Error("Envoi non confirmé");
    setMessages(current => current.some(item => item.id === id) ? current : [...current, row]);
    window.dispatchEvent(new CustomEvent<MessageReceiptScope>("qmaps:messages-updated", {
      detail: { accountId: viewerId, conversationId },
    }));
    return true;
  };

  const sendMessage = async (id: string, body: string) => {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || status !== "ready" || user?.id !== viewerId) throw new Error("Fil non confirmé");
    const row = await ownedApi<MessageRecord>(
      "me/conversations/" + encodeURIComponent(conversationId) + "/messages?" + accountQuery(viewerId),
      "POST", { id, body }, signal,
    );
    if (signal.aborted) throw new Error("Fil non confirmé");
    checkResult(row, id, body, false);
  };

  const verifyMessage = async (id: string, body: string) => {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || user?.id !== viewerId) throw new Error("Fil non confirmé");
    try {
      const row = await ownedApi<MessageRecord>(
        "me/conversations/" + encodeURIComponent(conversationId) + "/messages/" + encodeURIComponent(id) +
          "?" + accountQuery(viewerId),
        "GET", undefined, signal,
      );
      if (signal.aborted) throw new Error("Fil non confirmé");
      return checkResult(row, id, body, true);
    } catch (error) {
      if (error instanceof QmapsRequestError && error.status === 404) return false;
      throw error;
    }
  };

  return { messages, participants, hasOlderMessages, status, sendMessage, verifyMessage, reload: () => {
    setStatus("loading");
    setRetry(value => value + 1);
  } };
};
