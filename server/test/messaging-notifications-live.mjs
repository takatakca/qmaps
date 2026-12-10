import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyMessagingNotifications({ localApi, viewer, recipient, outsider, fixtureSql }) {
  const local = new URL(localApi);
  assert.ok(local.protocol === "http:" && ["127.0.0.1","localhost"].includes(local.hostname),
    "Disposable local API required");
  const query = actor => "?account=" + encodeURIComponent(actor.user_id);
  const prefix = randomUUID().slice(0, 8);
  const requestId = randomUUID();
  const duplicateRequestId = randomUUID();
  const conversationMessageId = randomUUID();
  const notificationUnread = randomUUID();
  const notificationSecond = randomUUID();
  const notificationOther = randomUUID();
  const name = "QMAPS message " + prefix;

  const sql = statement => fixtureSql({
    viewer: viewer.user_id,
    recipient: recipient.user_id,
    outsider: outsider.user_id,
    viewer_name: name + " viewer",
    recipient_name: name + " recipient",
    outsider_name: name + " outsider",
    notification_unread: notificationUnread,
    notification_second: notificationSecond,
    notification_other: notificationOther,
  }, statement);

  sql([
    "DELETE FROM public.profiles WHERE id IN (:'viewer',:'recipient',:'outsider');",
    "UPDATE auth.users SET raw_user_meta_data=raw_user_meta_data||jsonb_build_object('display_name',:'viewer_name') WHERE id=:'viewer';",
    "UPDATE auth.users SET raw_user_meta_data=raw_user_meta_data||jsonb_build_object('display_name',:'recipient_name') WHERE id=:'recipient';",
    "UPDATE auth.users SET raw_user_meta_data=raw_user_meta_data||jsonb_build_object('display_name',:'outsider_name') WHERE id=:'outsider';",
    "INSERT INTO public.notifications(id,user_id,type,title,body,link,is_read) VALUES",
    " (:'notification_unread',:'viewer','message','Notification privée','À lire','/messages',false),",
    " (:'notification_second',:'viewer','system','Deuxième notification','À lire aussi',null,false),",
    " (:'notification_other',:'recipient','message','Notification autre compte','Privée',null,false);",
  ].join("\n"));

  async function request(path, { actor, method = "GET", body, status = 200, browser = true, privateCache = false } = {}) {
    const headers = {};
    if (actor && browser) headers.Cookie = "__Host-qmaps_session=" + actor.token;
    if (actor && !browser) headers.Authorization = "Bearer " + actor.token;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (browser && method !== "GET" && method !== "HEAD") headers.Origin = "https://qmaps.ca";
    const response = await fetch(new URL("/v1/" + (browser ? "browser/" : "") + path, local), {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    const responseText = await response.clone().text();
    assert.equal(response.status, status,
      method + " " + path + " returned " + response.status + ": " + responseText.slice(0, 500));
    assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/i);
    if (privateCache) assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response.status === 204 ? null : response.json();
  }

  const broadSearch = await request("me/message-recipients" + query(viewer), { actor: viewer, privateCache: true });
  assert.deepEqual(broadSearch, [], "Empty recipient searches must not enumerate accounts");
  const oneCharacterSearch = await request("me/message-recipients" + query(viewer) + "&q=a", { actor: viewer });
  assert.deepEqual(oneCharacterSearch, [], "One-character recipient searches must not enumerate accounts");
  const recipientSearchPath = "me/message-recipients" + query(viewer) + "&q=" + encodeURIComponent(name + " recipient");
  const recipients = await request(recipientSearchPath, { actor: viewer, privateCache: true });
  assert.deepEqual(recipients.map(row => row.id), [recipient.user_id]);
  assert.deepEqual(Object.keys(recipients[0]).sort(), ["avatar_url","display_name","id"]);
  assert.equal(recipients[0].display_name, name + " recipient");
  assert.equal(recipients[0].avatar_url, null);
  await request("me/message-recipients" + query(viewer), { status: 401, privateCache: true });
  await request("me/message-recipients" + query(viewer), { actor: recipient, status: 409 });
  const nativeRecipients = await request(recipientSearchPath, { actor: viewer, browser: false });
  assert.deepEqual(nativeRecipients.map(row => row.id), [recipient.user_id]);

  const createPath = "me/conversations" + query(viewer);
  const createBody = { participantId: recipient.user_id, requestId };
  const created = await request(createPath, { actor: viewer, method: "POST", status: 201, body: createBody });
  assert.match(created.id, /^[0-9a-f-]{36}$/i);
  const replay = await request(createPath, { actor: viewer, method: "POST", status: 201, body: createBody });
  assert.equal(replay.id, created.id, "An ambiguous create replay must return the same conversation");
  const samePair = await request(createPath, {
    actor: viewer, method: "POST", status: 201,
    body: { participantId: recipient.user_id, requestId: duplicateRequestId },
  });
  assert.equal(samePair.id, created.id, "A pair must not receive duplicate one-to-one conversations");
  await request(createPath, {
    actor: viewer, method: "POST", status: 409,
    body: { participantId: outsider.user_id, requestId },
  });

  const viewerConversations = await request("me/conversations" + query(viewer), { actor: viewer, privateCache: true });
  const recipientConversations = await request("me/conversations" + query(recipient), { actor: recipient });
  const outsiderConversations = await request("me/conversations" + query(outsider), { actor: outsider });
  assert.equal(viewerConversations.length, 1);
  assert.equal(recipientConversations.length, 1);
  assert.equal(outsiderConversations.length, 0);
  assert.equal(viewerConversations[0].id, created.id);
  assert.deepEqual(viewerConversations[0].participants.map(row => row.id), [recipient.user_id]);
  await request("me/conversations" + query(viewer), { status: 401 });
  await request("me/conversations" + query(viewer), { actor: recipient, status: 409 });

  const viewerThread = await request("me/conversations/" + created.id + query(viewer), { actor: viewer, privateCache: true });
  assert.deepEqual(viewerThread.participants.map(row => row.id).sort(), [viewer.user_id,recipient.user_id].sort());
  assert.equal(viewerThread.participants.find(row => row.id === recipient.user_id).display_name, name + " recipient");
  assert.deepEqual(viewerThread.messages, []);
  const recipientThread = await request("me/conversations/" + created.id + query(recipient), { actor: recipient });
  assert.deepEqual(recipientThread.messages, []);
  await request("me/conversations/" + created.id + query(outsider), { actor: outsider, status: 404 });
  await request("me/conversations/" + created.id + query(viewer), { status: 401 });

  const messagesPath = "me/conversations/" + created.id + "/messages" + query(viewer);
  const messageBody = { id: conversationMessageId, body: "Bonjour QMAPS" };
  const sent = await request(messagesPath, { actor: viewer, method: "POST", status: 201, body: messageBody });
  assert.deepEqual(
    { id: sent.id, conversation_id: sent.conversation_id, sender_id: sent.sender_id, body: sent.body, is_read: sent.is_read },
    { id: conversationMessageId, conversation_id: created.id, sender_id: viewer.user_id, body: "Bonjour QMAPS", is_read: false },
  );
  const sentReplay = await request(messagesPath, { actor: viewer, method: "POST", status: 201, body: messageBody });
  assert.equal(sentReplay.id, sent.id);
  await request(messagesPath, {
    actor: viewer, method: "POST", status: 409, body: { id: conversationMessageId, body: "Autre texte" },
  });
  const recipientMessages = await request("me/conversations/" + created.id + query(recipient), { actor: recipient });
  assert.equal(recipientMessages.messages.length, 1);
  assert.equal(recipientMessages.messages[0].id, conversationMessageId);
  const exactReceipt = await request(
    "me/conversations/" + created.id + "/messages/" + conversationMessageId + query(viewer), { actor: viewer },
  );
  assert.equal(exactReceipt.body, "Bonjour QMAPS");
  await request("me/conversations/" + created.id + "/messages/" + conversationMessageId + query(recipient),
    { actor: recipient, status: 404 });
  await request("me/conversations/" + created.id + "/messages/" + conversationMessageId + query(outsider),
    { actor: outsider, status: 404 });

  const recipientUnreadBefore = await request("me/unread-counts" + query(recipient), { actor: recipient });
  assert.equal(recipientUnreadBefore.unread_messages, 1);
  assert.equal(recipientUnreadBefore.unread_notifications, 1);
  const readPath = "me/conversations/" + created.id + "/read" + query(recipient);
  assert.deepEqual(await request(readPath, { actor: recipient, method: "POST", body: {} }), { updatedCount: 1 });
  assert.deepEqual(await request(readPath, { actor: recipient, method: "POST", body: {} }), { updatedCount: 0 });
  const viewerRead = await request("me/conversations/" + created.id + "/read" + query(viewer),
    { actor: viewer, method: "POST", body: {} });
  assert.equal(viewerRead.updatedCount, 0);
  const afterRead = await request("me/conversations/" + created.id + query(recipient), { actor: recipient });
  assert.equal(afterRead.messages[0].is_read, true);

  const viewerNotifications = await request("me/notifications" + query(viewer), { actor: viewer, privateCache: true });
  const recipientNotifications = await request("me/notifications" + query(recipient), { actor: recipient });
  assert.equal(viewerNotifications.length, 2);
  assert.ok(viewerNotifications.every(row => row.user_id === viewer.user_id));
  assert.equal(recipientNotifications.length, 1);
  assert.equal(recipientNotifications[0].id, notificationOther);
  await request("me/notifications" + query(viewer), { status: 401 });
  await request("me/notifications" + query(viewer), { actor: recipient, status: 409 });

  const readOnePath = "me/notifications/" + notificationUnread + "/read" + query(viewer);
  assert.deepEqual(await request(readOnePath, { actor: viewer, method: "PATCH", body: {} }),
    { id: notificationUnread, is_read: true });
  assert.deepEqual(await request(readOnePath, { actor: viewer, method: "PATCH", body: {} }),
    { id: notificationUnread, is_read: true });
  const readAllPath = "me/notifications/read" + query(viewer);
  assert.deepEqual(await request(readAllPath, { actor: viewer, method: "PATCH", body: {} }), { updatedCount: 1 });
  assert.deepEqual(await request(readAllPath, { actor: viewer, method: "PATCH", body: {} }), { updatedCount: 0 });
  const afterAllRead = await request("me/notifications" + query(viewer), { actor: viewer });
  assert.ok(afterAllRead.every(row => row.is_read === true));
  const recipientStillUnread = await request("me/notifications" + query(recipient), { actor: recipient });
  assert.equal(recipientStillUnread[0].is_read, false);

  const viewerCounts = await request("me/unread-counts" + query(viewer), { actor: viewer });
  const recipientCounts = await request("me/unread-counts" + query(recipient), { actor: recipient });
  assert.deepEqual(viewerCounts, { unread_notifications: 0, unread_messages: 0 });
  assert.deepEqual(recipientCounts, { unread_notifications: 1, unread_messages: 0 });
  await request("me/unread-counts" + query(viewer), { actor: recipient, status: 409 });
  await request("me/unread-counts" + query(viewer), { status: 401 });

  sql([
    "DO $messaging_grants$",
    "BEGIN",
    "  IF NOT has_function_privilege('authenticated','public.qmaps_search_message_recipients(text)','EXECUTE')",
    "    OR NOT has_function_privilege('authenticated','public.qmaps_create_conversation(uuid,uuid)','EXECUTE')",
    "    OR NOT has_function_privilege('authenticated','public.qmaps_mark_conversation_read(uuid)','EXECUTE')",
    "    OR NOT has_function_privilege('authenticated','public.qmaps_read_conversation_participants(uuid)','EXECUTE')",
    "    OR has_function_privilege('anon','public.qmaps_read_conversation_participants(uuid)','EXECUTE')",
    "    OR has_function_privilege('anon','public.qmaps_search_message_recipients(text)','EXECUTE')",

    "    OR has_table_privilege('authenticated','qmaps_private.conversation_creation_receipts','SELECT')",
    "    OR has_table_privilege('anon','qmaps_private.conversation_creation_receipts','SELECT')",
    "    OR NOT has_table_privilege('authenticated','public.conversations','SELECT')",
    "    OR has_table_privilege('authenticated','public.conversations','INSERT')",
    "    OR NOT has_table_privilege('authenticated','public.conversation_participants','SELECT')",
    "    OR has_table_privilege('authenticated','public.conversation_participants','INSERT')",
    "    OR NOT has_table_privilege('authenticated','public.messages','SELECT')",
    "    OR NOT has_table_privilege('authenticated','public.messages','INSERT')",
    "    OR has_table_privilege('authenticated','public.messages','UPDATE')",
    "    OR NOT has_table_privilege('authenticated','public.notifications','SELECT')",
    "    OR has_table_privilege('authenticated','public.notifications','UPDATE')",
    "    OR NOT has_column_privilege('authenticated','public.notifications','is_read','UPDATE')",

    "    OR has_table_privilege('anon','public.messages','SELECT')",
    "    OR has_table_privilege('anon','public.notifications','SELECT')",
    "    OR NOT has_column_privilege('qmaps_gateway','auth.users','id','SELECT')",
    "    OR NOT has_column_privilege('qmaps_gateway','auth.users','raw_user_meta_data','SELECT')",
    "    OR NOT has_column_privilege('qmaps_gateway','auth.users','deleted_at','SELECT')",
    "    OR NOT has_column_privilege('qmaps_gateway','public.profiles','id','SELECT')",
    "    OR NOT has_column_privilege('qmaps_gateway','public.profiles','display_name','SELECT')",
    "    OR NOT has_column_privilege('qmaps_gateway','public.profiles','avatar_url','SELECT')",
    "    OR NOT has_table_privilege('qmaps_gateway','public.conversations','SELECT')",
    "    OR NOT has_table_privilege('qmaps_gateway','public.conversations','INSERT')",
    "    OR NOT has_table_privilege('qmaps_gateway','public.conversation_participants','SELECT')",
    "    OR NOT has_table_privilege('qmaps_gateway','public.conversation_participants','INSERT')",
    "    OR NOT has_table_privilege('qmaps_gateway','public.messages','SELECT')",
    "    OR NOT has_table_privilege('qmaps_gateway','public.messages','INSERT')",
    "    OR has_table_privilege('qmaps_gateway','public.messages','UPDATE')",
    "    OR NOT has_column_privilege('qmaps_gateway','public.messages','is_read','UPDATE')",
    "  THEN RAISE EXCEPTION 'Independent messaging privileges are too broad or incomplete'; END IF;",
    "END",
    "$messaging_grants$;",
  ].join("\n"));
  console.log("QMAPS independent messaging: recipient privacy, account binding, conversation create receipts, message receipts, read transitions, notification isolation and unread counts passed.");
}
