import assert from "node:assert/strict";
import test from "node:test";
import { transaction } from "../accounts.mjs";
import { ownerReviewSelection, publishOwnerReply, readOwnerReviews } from "../owner-reviews.mjs";

const place = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const anotherPlace = "1944a6d1-a00d-49b9-84b0-c480074e3f27";
const owner = "1c94d892-3bc2-5237-99a2-71502232c0cc";
const anotherOwner = "1c94d892-3bc2-5237-99a2-71502232c0dd";
const time = "2026-11-01T00:00:00.000021Z";
const id = n => `2155ce85-5e7d-4df4-a0ea-${String(n).padStart(12, "0")}`;
const encode = tuple => Buffer.from(JSON.stringify(tuple)).toString("base64url");

test("owner cursors preserve microseconds and belong to exactly one account and place", () => {
  const cursor = encode([place, owner, time, id(100)]);
  const params = new URLSearchParams({ after: cursor });
  assert.deepEqual(ownerReviewSelection(params, place, owner), { time, id: id(100) });
  assert.throws(() => ownerReviewSelection(params, anotherPlace, owner), { status: 400 });
  assert.throws(() => ownerReviewSelection(params, place, anotherOwner), { status: 400 });
  for (const invalid of [
    `after=${cursor}&review=${id(100)}`, `after=${cursor}&after=${cursor}`, "after=", `after=${cursor}%3D`,
    `after=${encode([place, owner, "2026-11-31T00:00:00.000021Z", id(100)])}`,
    `after=${encode([place, owner, "2026-11-01T00:00:00.000Z", id(100)])}`,
  ]) assert.throws(() => ownerReviewSelection(new URLSearchParams(invalid), place, owner), { status: 400 });
});

test("lookahead returns a continuation after the last visible row rather than after the lookahead", async () => {
  const items = Array.from({ length: 101 }, (_, index) => ({ id: id(index + 1), created_at: time }));
  const db = { query: async (sql, values) => {
    assert.deepEqual(values, [place, owner, null, null, null, 101]);
    assert.match(sql, /WHERE b\.id=\$1 AND b\.owner_user_id=\$2 AND b\.is_active/);
    assert.match(sql, /r\.created_at=\$4::timestamptz AND r\.id>\$5::uuid/);
    return { rows: [{ items }] };
  } };
  const page = await readOwnerReviews(db, place, owner, {});
  assert.deepEqual(page.items, items.slice(0, 100));
  const after = ownerReviewSelection(new URLSearchParams({ after: page.nextAfter }), place, owner);
  assert.deepEqual(after, { time, id: id(100) });
});

test("exact older review reads are scoped and empty owned reads are distinct from unavailable ownership", async () => {
  const exact = ownerReviewSelection(new URLSearchParams({ review: id(101) }), place, owner);
  const items = [{ id: id(101), created_at: time, owner_reply: "Réponse de recette." }];
  const query = rows => ({ query: async (_sql, values) => {
    assert.deepEqual(values, [place, owner, id(101), null, null, 1]);
    return { rows };
  } });
  assert.deepEqual(await readOwnerReviews(query([{ items }]), place, owner, exact), { items, nextAfter: null });
  assert.deepEqual(await readOwnerReviews(query([{ items: [] }]), place, owner, exact), { items: [], nextAfter: null });
  await assert.rejects(readOwnerReviews(query([]), place, owner, exact), { status: 404 });
});

const version = "a".repeat(64);
const visible = reviewVersion => [{ items: [{ id: id(1), reviewVersion }] }];
const rolledBack = ["BEGIN ISOLATION LEVEL REPEATABLE READ", "read", "write", "ROLLBACK", "release"];

function interruptedReply(code, afterRollback) {
  const calls = [];
  const db = {
    async query(sql, values) {
      if (sql.includes("SELECT page.items")) {
        assert.deepEqual(values, [place, owner, id(1), null, null, 1]);
        calls.push("read");
        return { rows: calls.includes("release") ? afterRollback() : visible(version) };
      }
      if (sql.includes("qmaps_publish_owner_reply")) {
        assert.deepEqual(values, [place, id(1), "Merci"]);
        calls.push("write");
        throw Object.assign(new Error("interrupted write"), { code });
      }
      calls.push(sql);
    },
    release() { calls.push("release"); },
  };
  const scoped = (viewer, work, options) => {
    assert.equal(viewer, owner);
    return transaction({ connect: async () => db }, work, options);
  };
  return { calls, publish: expected => publishOwnerReply(scoped, owner, place, id(1), "Merci", expected) };
}

for (const [scenario, rows, status, message] of [
  ["a transfer", [], 403, "Accès refusé"],
  ["a hidden review", [{ items: [] }], 404, "Avis introuvable"],
  ["a changed review or reply", visible("b".repeat(64)), 409, "L’avis ou la réponse a changé depuis la lecture"],
  ["an unchanged review", visible(version), 409, "Publication interrompue par une modification simultanée"],
]) {
  test(`a fresh read after rollback distinguishes ${scenario} without replaying the reply`, async () => {
    for (const code of ["40001", "40P01"]) {
      const { calls, publish } = interruptedReply(code, () => rows);
      await assert.rejects(publish(version), { status, message });
      assert.deepEqual(calls.slice(0, -2), [...rolledBack, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", "read"]);
      assert.match(calls.at(-2), /^(COMMIT|ROLLBACK)$/);
      assert.equal(calls.at(-1), "release");
    }
  });
}

test("a failed diagnostic read propagates once, without guessing the result", async () => {
  const failure = Object.assign(new Error("interrupted read"), { code: "40001" });
  const { calls, publish } = interruptedReply("40P01", () => { throw failure; });
  await assert.rejects(publish(version), error => error === failure);
  assert.deepEqual(calls, [...rolledBack, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", "read", "ROLLBACK", "release"]);
});

test("legacy replies and unrelated SQL errors do not trigger a diagnostic read", async () => {
  const legacy = interruptedReply("40001");
  await assert.rejects(legacy.publish(undefined), { code: "40001" });
  assert.deepEqual(legacy.calls, ["BEGIN", "write", "ROLLBACK", "release"]);
  const denied = interruptedReply("42501");
  await assert.rejects(denied.publish(version), { code: "42501" });
  assert.deepEqual(denied.calls, rolledBack);
});
