import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { ConversationSummary, MessageRecord, ProfileSummary } from "@/lib/social";

const unique = <T,>(items: T[]) => Array.from(new Set(items));

type ConversationListState = {
  accountId: string;
  status: "loading" | "failed" | "ready";
  conversations: ConversationSummary[];
};

export const useConversations = () => {
  const { user, loading: authLoading } = useAuth();
  const accountId = authLoading ? null : user?.id ?? null;
  const activeAccountId = useRef(accountId);
  activeAccountId.current = accountId;
  const request = useRef<AbortController | null>(null);
  const [result, setResult] = useState<ConversationListState | null>(null);

  const refresh = useCallback(async () => {
    // An old callback must not interrupt a read belonging to the new account.
    if (!accountId || activeAccountId.current !== accountId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const signal = controller.signal;
    const current = () => !signal.aborted && request.current === controller && activeAccountId.current === accountId;
    setResult({ accountId, status: "loading", conversations: [] });

    try {
      const { data: participantRows, error: membershipError } = await supabase
        .from("conversation_participants")
        .select("conversation_id")
        .eq("user_id", accountId)
        .abortSignal(signal);
      if (!current()) return;
      if (membershipError || !Array.isArray(participantRows)) throw new Error("Conversations non confirmées");

      const conversationIds = unique(participantRows.map(row => row.conversation_id));
      if (!conversationIds.length) {
        setResult({ accountId, status: "ready", conversations: [] });
        return;
      }

      const [conversations, participants, messages] = await Promise.all([
        supabase.from("conversations").select("*").in("id", conversationIds).order("updated_at", { ascending: false }).abortSignal(signal),
        supabase.from("conversation_participants").select("conversation_id, user_id").in("conversation_id", conversationIds).abortSignal(signal),
        supabase.from("messages").select("*").in("conversation_id", conversationIds).order("created_at", { ascending: false }).abortSignal(signal),
      ]);
      if (!current()) return;
      if (conversations.error || !Array.isArray(conversations.data) ||
          participants.error || !Array.isArray(participants.data) ||
          messages.error || !Array.isArray(messages.data)) throw new Error("Conversations non confirmées");

      const participantUserIds = unique(participants.data.map(row => row.user_id));
      const { data: profilesData, error: profilesError } = participantUserIds.length
        ? await supabase.from("profiles").select("id, display_name, avatar_url").in("id", participantUserIds).abortSignal(signal)
        : { data: [], error: null };
      if (!current()) return;
      if (profilesError || !Array.isArray(profilesData)) throw new Error("Conversations non confirmées");

      const profilesMap = new Map<string, ProfileSummary>();
      for (const profile of profilesData) profilesMap.set(profile.id, profile);

      const messagesByConversation = new Map<string, MessageRecord[]>();
      for (const message of messages.data) {
        const list = messagesByConversation.get(message.conversation_id) || [];
        list.push(message);
        messagesByConversation.set(message.conversation_id, list);
      }

      const participantsByConversation = new Map<string, ProfileSummary[]>();
      for (const participant of participants.data) {
        const list = participantsByConversation.get(participant.conversation_id) || [];
        const profile = profilesMap.get(participant.user_id) || { id: participant.user_id, display_name: "Utilisateur" };
        list.push(profile);
        participantsByConversation.set(participant.conversation_id, list);
      }

      const next = conversations.data.map(conversation => {
        const messages = messagesByConversation.get(conversation.id) || [];
        const participants = (participantsByConversation.get(conversation.id) || []).filter(profile => profile.id !== accountId);
        const unreadCount = messages.filter(message => !message.is_read && message.sender_id !== accountId).length;

        return {
          id: conversation.id,
          created_at: conversation.created_at,
          updated_at: conversation.updated_at,
          last_message: messages[0]?.body || null,
          last_message_at: messages[0]?.created_at || null,
          unread_count: unreadCount,
          participants,
        } satisfies ConversationSummary;
      });
      setResult({ accountId, status: "ready", conversations: next });
    } catch {
      if (current()) setResult({ accountId, status: "failed", conversations: [] });
    }
  }, [accountId]);

  const createConversation = useCallback(async (participantId: string) => {
    if (!user) throw new Error("not-authenticated");

    const { data: ownParticipation, error: participationError } = await supabase
      .from("conversation_participants")
      .select("conversation_id")
      .eq("user_id", user.id);
    if (participationError || !Array.isArray(ownParticipation) || ownParticipation.some(row =>
      typeof row?.conversation_id !== "string" || !row.conversation_id.trim())) {
      throw new Error("Conversations non confirmées");
    }

    const existingConversationIds = unique(ownParticipation.map(row => row.conversation_id));
    if (existingConversationIds.length) {
      const { data: existingOther, error: recipientError } = await supabase
        .from("conversation_participants")
        .select("conversation_id, user_id")
        .in("conversation_id", existingConversationIds)
        .eq("user_id", participantId);
      if (recipientError || !Array.isArray(existingOther) || existingOther.some(row =>
        row?.user_id !== participantId || !existingConversationIds.includes(row.conversation_id))) {
        throw new Error("Conversations non confirmées");
      }
      if (existingOther.length) return existingOther[0].conversation_id;
    }

    const { data: conversation, error: conversationError } = await supabase
      .from("conversations")
      .insert({ created_by: user.id })
      .select("id")
      .single();

    const insertedConversation = (conversation as unknown) as { id: string } | null;
    if (conversationError || !insertedConversation) throw conversationError || new Error("conversation-create-failed");

    const { error: participantsError } = await supabase
      .from("conversation_participants")
      .insert([
        { conversation_id: insertedConversation.id, user_id: user.id },
        { conversation_id: insertedConversation.id, user_id: participantId },
      ]);

    if (participantsError) throw participantsError;
    await refresh();
    window.dispatchEvent(new CustomEvent("qmaps:messages-updated"));
    return insertedConversation.id;
  }, [refresh, user]);

  useEffect(() => {
    void refresh();
    return () => request.current?.abort();
  }, [refresh]);

  // Hide the previous identity's data during render, before effect cleanup.
  const current = accountId && result?.accountId === accountId ? result : null;
  return {
    conversations: current?.status === "ready" ? current.conversations : [],
    loading: authLoading || Boolean(accountId && (!current || current.status === "loading")),
    error: current?.status === "failed",
    refresh,
    createConversation,
  };
};

const messageFields = "id,conversation_id,sender_id,body,is_read,created_at";

export const useConversationThread = (conversationId: string, viewerId: string) => {
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [participants, setParticipants] = useState<ProfileSummary[]>([]);
  const [status, setStatus] = useState<"loading" | "failed" | "ready">("loading");
  const [retry, setRetry] = useState(0);
  const scope = useRef<AbortController | null>(null);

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
    void (async () => {
      try {
        const [messageResult, participantResult] = await Promise.all([
          supabase.from("messages").select(messageFields).eq("conversation_id", conversationId)
            .order("created_at", { ascending: true }).abortSignal(signal),
          supabase.from("conversation_participants").select("user_id").eq("conversation_id", conversationId).abortSignal(signal),
        ]);
        if (signal.aborted) return;
        if (messageResult.error || !Array.isArray(messageResult.data) ||
            messageResult.data.some(row => row.conversation_id !== conversationId) ||
            participantResult.error || !Array.isArray(participantResult.data) ||
            !participantResult.data.some(row => row.user_id === viewerId)) throw new Error("Fil non confirmé");
        const ids = unique(participantResult.data.map(row => row.user_id));
        const { data } = await supabase.from("profiles").select("id,display_name,avatar_url")
          .in("id", ids).abortSignal(signal);
        if (signal.aborted) return;

        setParticipants(Array.isArray(data) ? data.filter(profile => ids.includes(profile.id)) : []);
        setMessages(messageResult.data);
        setStatus("ready");
        // A requested verification or retry is always read-only.
        if (retry === 0 && messageResult.data.some(row => !row.is_read && row.sender_id !== viewerId)) {
          const { error } = await supabase.from("messages").update({ is_read: true })
            .eq("conversation_id", conversationId).neq("sender_id", viewerId).eq("is_read", false).abortSignal(signal);
          if (!error && !signal.aborted) window.dispatchEvent(new CustomEvent("qmaps:messages-updated"));
        }
      } catch {
        if (!signal.aborted) setStatus(current => current === "ready" ? current : "failed");
      }
    })();
    return () => controller.abort();
  }, [conversationId, retry, viewerId]);

  const checkResult = (data: MessageRecord[] | null, id: string, body: string, allowMissing: boolean) => {
    if (Array.isArray(data) && data.length === 0 && allowMissing) return false;
    const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
    if (!row || row.id !== id || row.conversation_id !== conversationId || row.sender_id !== viewerId || row.body !== body) {
      throw new Error("Envoi non confirmé");
    }
    setMessages(current => current.some(item => item.id === id) ? current : [...current, row]);
    window.dispatchEvent(new CustomEvent("qmaps:messages-updated"));
    return true;
  };

  const sendMessage = async (id: string, body: string) => {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || status !== "ready") throw new Error("Fil non confirmé");
    const { data, error } = await supabase.from("messages")
      .insert({ id, conversation_id: conversationId, sender_id: viewerId, body })
      .select(messageFields).abortSignal(signal);
    if (signal.aborted || error) throw new Error("Envoi non confirmé");
    checkResult(data, id, body, false);
  };

  const verifyMessage = async (id: string, body: string) => {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted) throw new Error("Fil non confirmé");
    const { data, error } = await supabase.from("messages").select(messageFields)
      .eq("id", id).eq("conversation_id", conversationId).eq("sender_id", viewerId).limit(2).abortSignal(signal);
    if (signal.aborted || error) throw new Error("Envoi non confirmé");
    return checkResult(data, id, body, true);
  };

  return { messages, participants, status, sendMessage, verifyMessage, reload: () => {
    setStatus("loading");
    setRetry(value => value + 1);
  } };
};
