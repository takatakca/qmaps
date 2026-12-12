const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const uuidValue = new RegExp("^" + uuid + "$", "i");
// The receipt table is private. Capability checks run also under authenticated,
// so inspect its existence without resolving or granting access to that schema.
export const messagingReady = `
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='qmaps_private' AND c.relname='conversation_creation_receipts'
      AND c.relkind IN ('r','p')
  )
  AND NOT EXISTS (
    SELECT 1 FROM (VALUES
      ('public.qmaps_search_message_recipients(text)'),
      ('public.qmaps_create_conversation(uuid,uuid)'),
      ('public.qmaps_mark_conversation_read(uuid)'),
      ('public.qmaps_read_conversation_participants(uuid)')
    ) AS required(signature)
    WHERE has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE') IS DISTINCT FROM true
  )`;

function requireUser(id, ApiError) {
  if (!id) throw new ApiError(401, "Connexion requise");
  return id;
}
function requireBoundAccount(params, id, ApiError) {
  const accounts = params.getAll("account");
  if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
    throw new ApiError(400, "Compte de lecture invalide");
  if (accounts[0] !== id) throw new ApiError(409, "Session modifiée");
}
function codePointLength(value) {
  return Array.from(value).length;
}
async function ensureReady(db, ApiError) {
  const result = await db.query("SELECT (" + messagingReady + ") AS available");
  if (result.rows[0]?.available !== true) throw new ApiError(404, "Introuvable");
}
const query = (lines) => lines.join("\n");

export async function handleMessagingRoute({ req, res, url, path, method, id, pool, body, ApiError, reply, scoped }) {
  const ownConversations = path === "/v1/me/conversations";
  const ownMessageRecipients = path === "/v1/me/message-recipients";
  const ownNotifications = path === "/v1/me/notifications";
  const ownNotificationsReadAll = path === "/v1/me/notifications/read";
  const ownUnreadCounts = path === "/v1/me/unread-counts";
  const ownConversationThread = new RegExp("^/v1/me/conversations/(" + uuid + ")$", "i").exec(path);
  const ownConversationMessages = new RegExp("^/v1/me/conversations/(" + uuid + ")/messages$", "i").exec(path);
  const ownConversationMessageReceipt = new RegExp("^/v1/me/conversations/(" + uuid + ")/messages/(" + uuid + ")$", "i").exec(path);
  const ownConversationRead = new RegExp("^/v1/me/conversations/(" + uuid + ")/read$", "i").exec(path);
  const ownNotificationRead = new RegExp("^/v1/me/notifications/(" + uuid + ")/read$", "i").exec(path);
  const matched = ownConversations || ownMessageRecipients || ownNotifications || ownNotificationsReadAll ||
    ownUnreadCounts || ownConversationThread || ownConversationMessages || ownConversationMessageReceipt ||
    ownConversationRead || ownNotificationRead;
  if (!matched) return false;
  res.setHeader("Cache-Control", "private, no-store");

  if (ownMessageRecipients && method === "GET") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    if (url.searchParams.getAll("q").length > 1) throw new ApiError(400, "Recherche invalide");
    const term = url.searchParams.get("q") ?? "";
    if (term.length > 100 || /[\u0000-\u001f\u007f]/.test(term)) throw new ApiError(400, "Recherche invalide");
    if (term.trim().length < 2) {
      reply(res, 200, []);
      return true;
    }
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query("SELECT id,display_name,avatar_url FROM public.qmaps_search_message_recipients($1)", [term]);
    }, { readOnly: true });
    reply(res, 200, result.rows);
    return true;
  }

  if (ownConversations && method === "GET") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query(query([
        "SELECT c.id,c.created_at,c.updated_at,",
        " latest.body AS last_message,latest.created_at AS last_message_at,",
        " coalesce(unread.total,0)::int AS unread_count,coalesce(participants.items,'[]'::jsonb) AS participants",
        "FROM public.conversations c",
        "JOIN public.conversation_participants mine ON mine.conversation_id=c.id AND mine.user_id=$1",
        "LEFT JOIN LATERAL (",
        " SELECT m.body,m.created_at FROM public.messages m WHERE m.conversation_id=c.id",
        " ORDER BY m.created_at DESC,m.id DESC LIMIT 1",
        ") latest ON true",
        "LEFT JOIN LATERAL (",
        " SELECT count(*)::int AS total FROM public.messages m",
        " WHERE m.conversation_id=c.id AND m.sender_id<>$1 AND m.is_read=false",
        ") unread ON true",
        "LEFT JOIN LATERAL (",
        " SELECT jsonb_agg(jsonb_build_object('id',cp.user_id,'display_name',p.display_name,'avatar_url',p.avatar_url)",
        "   ORDER BY coalesce(p.display_name,''),cp.user_id) AS items",
        " FROM public.conversation_participants cp LEFT JOIN public.profiles p ON p.id=cp.user_id",
        " WHERE cp.conversation_id=c.id AND cp.user_id<>$1",
        ") participants ON true",
        "ORDER BY c.updated_at DESC,c.id DESC LIMIT 100",
      ]), [viewer]);
    }, { readOnly: true });
    reply(res, 200, result.rows);
    return true;
  }

  if (ownConversations && method === "POST") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const data = await body(req);
    if (Object.keys(data).length !== 2 ||
        typeof data.participantId !== "string" || data.participantId.length !== 36 || !uuidValue.test(data.participantId) ||
        typeof data.requestId !== "string" || data.requestId.length !== 36 || !uuidValue.test(data.requestId) ||
        data.participantId.toLowerCase() === viewer.toLowerCase())
      throw new ApiError(400, "Demande de conversation invalide");
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query("SELECT public.qmaps_create_conversation($1,$2) AS id", [data.participantId,data.requestId]);
    });
    const conversationId = result.rows[0]?.id;
    if (typeof conversationId !== "string" || !uuidValue.test(conversationId))
      throw new ApiError(500, "Conversation non confirmée");
    reply(res, 201, { id: conversationId });
    return true;
  }

  if (ownConversationThread && method === "GET") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const conversationId = ownConversationThread[1];
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      const conversation = await db.query(
        "SELECT id,created_at,updated_at FROM public.conversations WHERE id=$1", [conversationId],
      );
      if (!conversation.rowCount) throw new ApiError(404, "Conversation introuvable");
      const participants = await db.query(
        "SELECT id,display_name,avatar_url FROM public.qmaps_read_conversation_participants($1)",
        [conversationId],
      );
      if (!participants.rows.some(row => row.id === viewer)) throw new ApiError(404, "Conversation introuvable");
      const messages = await db.query(query([
        "SELECT id,conversation_id,sender_id,body,is_read,created_at FROM (",
        " SELECT id,conversation_id,sender_id,body,is_read,created_at FROM public.messages",
        " WHERE conversation_id=$1 ORDER BY created_at DESC,id DESC LIMIT 501",
        ") recent ORDER BY created_at,id",
      ]), [conversationId]);
      const hasOlderMessages = messages.rows.length > 500;
      return {
        conversation: conversation.rows[0],
        participants: participants.rows,
        messages: hasOlderMessages ? messages.rows.slice(-500) : messages.rows,
        hasOlderMessages,
      };
    }, { readOnly: true });
    reply(res, 200, result);
    return true;
  }

  if (ownConversationMessages && method === "POST") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const conversationId = ownConversationMessages[1];
    const data = await body(req, 16384);
    if (Object.keys(data).length !== 2 || typeof data.id !== "string" ||
        data.id.length !== 36 || !uuidValue.test(data.id) ||
        typeof data.body !== "string" || !data.body.isWellFormed() || data.body.includes("\u0000"))
      throw new ApiError(400, "Message invalide");
    const content = data.body.trim();
    if (!content || codePointLength(content) > 4000) throw new ApiError(400, "Message invalide");
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      const inserted = await db.query(query([
        "INSERT INTO public.messages(id,conversation_id,sender_id,body)",
        "VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING",
        "RETURNING id,conversation_id,sender_id,body,is_read,created_at",
      ]), [data.id,conversationId,viewer,content]);
      if (inserted.rowCount) return inserted.rows[0];
      const receipt = await db.query(query([
        "SELECT id,conversation_id,sender_id,body,is_read,created_at FROM public.messages",
        "WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 AND body=$4 LIMIT 2",
      ]), [data.id,conversationId,viewer,content]);
      if (receipt.rowCount !== 1) throw new ApiError(409, "Identifiant de message déjà utilisé");
      return receipt.rows[0];
    });
    reply(res, 201, result);
    return true;
  }

  if (ownConversationMessageReceipt && method === "GET") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const [, conversationId, messageId] = ownConversationMessageReceipt;
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query(query([
        "SELECT id,conversation_id,sender_id,body,is_read,created_at FROM public.messages",
        "WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 LIMIT 2",
      ]), [messageId,conversationId,viewer]);
    }, { readOnly: true });
    if (result.rowCount !== 1) throw new ApiError(404, "Reçu de message introuvable");
    reply(res, 200, result.rows[0]);
    return true;
  }

  if (ownConversationRead && method === "POST") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const conversationId = ownConversationRead[1];
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      const member = await db.query(
        "SELECT 1 FROM public.conversation_participants WHERE conversation_id=$1 AND user_id=$2",
        [conversationId,viewer],
      );
      if (!member.rowCount) throw new ApiError(404, "Conversation introuvable");
      const receipt = await db.query("SELECT public.qmaps_mark_conversation_read($1)::int AS updated_count", [conversationId]);
      return receipt.rows[0];
    });
    reply(res, 200, { updatedCount: result.updated_count });
    return true;
  }

  if (ownNotifications && method === "GET") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query(query([
        "SELECT id,user_id,type,title,body,image_url,link,is_read,created_at FROM public.notifications",
        "WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 200",
      ]), [viewer]);
    }, { readOnly: true });
    reply(res, 200, result.rows);
    return true;
  }

  if (ownNotificationsReadAll && method === "PATCH") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      const changed = await db.query(
        "UPDATE public.notifications SET is_read=true WHERE user_id=$1 AND is_read=false RETURNING id",
        [viewer],
      );
      return changed.rowCount;
    });
    reply(res, 200, { updatedCount: result });
    return true;
  }

  if (ownNotificationRead && method === "PATCH") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const notificationId = ownNotificationRead[1];
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      const changed = await db.query(
        "UPDATE public.notifications SET is_read=true WHERE id=$1 AND user_id=$2 AND is_read=false RETURNING id,is_read",
        [notificationId,viewer],
      );
      if (changed.rowCount === 1) return changed.rows[0];
      const prior = await db.query(
        "SELECT id,is_read FROM public.notifications WHERE id=$1 AND user_id=$2 LIMIT 2",
        [notificationId,viewer],
      );
      if (prior.rowCount !== 1) throw new ApiError(404, "Notification introuvable");
      return prior.rows[0];
    });
    reply(res, 200, result);
    return true;
  }

  if (ownUnreadCounts && method === "GET") {
    const viewer = requireUser(id, ApiError);
    requireBoundAccount(url.searchParams, viewer, ApiError);
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query(query([
        "SELECT",
        " (SELECT count(*)::int FROM public.notifications n WHERE n.user_id=$1 AND n.is_read=false) AS unread_notifications,",
        " (SELECT count(*)::int FROM public.messages m",
        "   JOIN public.conversation_participants cp ON cp.conversation_id=m.conversation_id AND cp.user_id=$1",
        "   WHERE m.sender_id<>$1 AND m.is_read=false) AS unread_messages",
      ]), [viewer]);
    }, { readOnly: true });
    reply(res, 200, result.rows[0]);
    return true;
  }

  return false;
}
