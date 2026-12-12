import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const schema = readFileSync(
  new URL("../../supabase/migrations/20261121060842_business_mailbox.sql", import.meta.url),
  "utf8",
);

function bound(path, account) {
  return path + (path.includes("?") ? "&" : "?") +
    new URLSearchParams({ account: account.user_id });
}

async function request(localApi, path, {
  token, method = "GET", data, status = 200,
} = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(localApi + path, {
    method,
    headers,
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, status, method + " " + path);
  return status === 204 ? null : response.json();
}

export async function verifyBusinessMail({
  localApi, owner, customer, outsider, place, fixtureSql,
}) {
  const existed = fixtureSql(
    "SELECT CASE WHEN to_regclass('public.business_mail') IS NULL THEN '' ELSE 'present' END;"
  ).trim() === "present";

  if (!existed) {
    const before = await request(localApi, "/v1/me", { token: customer.token });
    assert.equal(before.business_mail_available, false);
    fixtureSql(schema);
  }

  try {
    const after = await request(localApi, "/v1/me", { token: customer.token });
    assert.equal(after.business_mail_available, true);

    const thread = {
      businessId: place.id,
      merchantId: owner.user_id,
      customerId: customer.user_id,
    };
    const messageId = randomUUID();
    const firstBody = "Bonjour, est-ce encore disponible ?";
    const first = await request(
      localApi,
      bound("/v1/me/business-mail/messages", customer),
      {
        token: customer.token,
        method: "POST",
        status: 201,
        data: { id: messageId, ...thread, body: firstBody },
      },
    );
    assert.equal(first.id, messageId);
    assert.equal(first.author_id, customer.user_id);
    assert.equal(first.body, firstBody);
    assert.equal(first.business_id, place.id);
    assert.equal(first.merchant_id, owner.user_id);
    assert.equal(first.customer_id, customer.user_id);

    const replay = await request(
      localApi,
      bound("/v1/me/business-mail/messages", customer),
      {
        token: customer.token,
        method: "POST",
        status: 201,
        data: { id: messageId, ...thread, body: firstBody },
      },
    );
    assert.deepEqual(replay, first, "le même identifiant et le même contenu doivent rejouer le reçu exact");

    await request(
      localApi,
      bound("/v1/me/business-mail/messages", customer),
      {
        token: customer.token,
        method: "POST",
        status: 409,
        data: { id: messageId, ...thread, body: "Contenu différent" },
      },
    );

    const receipt = await request(
      localApi,
      bound("/v1/me/business-mail/messages/" + messageId, customer),
      { token: customer.token },
    );
    assert.deepEqual(receipt, first);

    const customerThreads = await request(
      localApi,
      bound("/v1/me/business-mail/threads?limit=21", customer),
      { token: customer.token },
    );
    assert.equal(customerThreads.length, 1);
    assert.equal(customerThreads[0].business_id, place.id);
    assert.equal(customerThreads[0].merchant_id, owner.user_id);
    assert.equal(customerThreads[0].customer_id, customer.user_id);
    assert.equal(customerThreads[0].body, firstBody);
    assert.equal(typeof customerThreads[0].business_name, "string");

    const ownerThreads = await request(
      localApi,
      bound("/v1/me/business-mail/threads?business=" + encodeURIComponent(place.id) + "&limit=21", owner),
      { token: owner.token },
    );
    assert.equal(ownerThreads.length, 1);
    assert.equal(ownerThreads[0].customer_id, customer.user_id);

    const beforeReply = await request(
      localApi,
      bound("/v1/me/business-mail/messages?" + new URLSearchParams({
        business: thread.businessId,
        merchant: thread.merchantId,
        customer: thread.customerId,
        limit: "21",
      }), owner),
      { token: owner.token },
    );
    assert.deepEqual(beforeReply.map(row => row.id), [messageId]);

    const replyId = randomUUID();
    const ownerReply = await request(
      localApi,
      bound("/v1/me/business-mail/messages", owner),
      {
        token: owner.token,
        method: "POST",
        status: 201,
        data: { id: replyId, ...thread, body: "Oui, nous vous répondons ici." },
      },
    );
    assert.equal(ownerReply.author_id, owner.user_id);

    const messages = await request(
      localApi,
      bound("/v1/me/business-mail/messages?" + new URLSearchParams({
        business: thread.businessId,
        merchant: thread.merchantId,
        customer: thread.customerId,
        limit: "21",
      }), customer),
      { token: customer.token },
    );
    assert.deepEqual(new Set(messages.map(row => row.id)), new Set([messageId, replyId]));

    await request(
      localApi,
      bound("/v1/me/business-mail/messages?" + new URLSearchParams({
        business: thread.businessId,
        merchant: thread.merchantId,
        customer: thread.customerId,
      }), outsider),
      { token: outsider.token, status: 404 },
    );

    await request(
      localApi,
      "/v1/me/business-mail/threads?account=" + encodeURIComponent(owner.user_id),
      { token: customer.token, status: 409 },
    );

    await request(
      localApi,
      "/v1/me/business-mail/threads?account=" + encodeURIComponent(customer.user_id),
      { status: 401 },
    );

    const unopened = {
      businessId: place.id,
      merchantId: owner.user_id,
      customerId: outsider.user_id,
    };
    await request(
      localApi,
      bound("/v1/me/business-mail/messages", owner),
      {
        token: owner.token,
        method: "POST",
        status: 403,
        data: {
          id: randomUUID(),
          ...unopened,
          body: "Un commerçant ne peut pas initier la conversation.",
        },
      },
    );

    await request(
      localApi,
      bound("/v1/me/business-mail/messages", customer),
      {
        token: customer.token,
        method: "POST",
        status: 403,
        data: {
          id: randomUUID(),
          businessId: place.id,
          merchantId: outsider.user_id,
          customerId: customer.user_id,
          body: "Un faux propriétaire doit être refusé.",
        },
      },
    );

    console.log("Business mail API: capability, exact receipts, participant isolation and customer-first guard verified.");
  } finally {
    if (!existed) {
      fixtureSql([
        "DROP VIEW IF EXISTS public.business_mail_threads;",
        "DROP TABLE IF EXISTS public.business_mail;",
        "DROP FUNCTION IF EXISTS public.check_business_reply();",
      ].join("\n"));
    }
  }
}
