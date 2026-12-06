import assert from "node:assert/strict";
import test from "node:test";
import { copiedPaths, comparePayload, parseInstalledPayload } from "./release-inputs.mjs";

const a = "a".repeat(64), b = "b".repeat(64), c = "c".repeat(64);
const wanted = new Map([["/app/index.mjs", a], ["/app/package.json", b]]);

test("maps only Docker COPY inputs and includes the copied initialization script twice", () => {
  assert.deepEqual(copiedPaths("server/index.mjs"), [["api", "/app/index.mjs"]]);
  assert.deepEqual(copiedPaths("server/package-lock.json"), [["api", "/app/package-lock.json"]]);
  for (const name of ["core", "policy"]) {
    const path = `supabase/functions/_shared/stripe-billing-${name}.mjs`;
    assert.deepEqual(copiedPaths(path), [["api", "/" + path]]);
  }
  assert.deepEqual(copiedPaths("supabase/functions/_shared/stripe-billing-supabase.mjs"), []);
  assert.deepEqual(copiedPaths("server/db/90-qmaps.sh"), [
    ["migrator", "/opt/qmaps/server/db/90-qmaps.sh"], ["migrator", "/docker-entrypoint-initdb.d/90-qmaps.sh"],
  ]);
  for (const path of ["supabase/migrations/one.sql", "ops/self-host/install.sh", "server/db/upgrades/example.sql"])
    assert.deepEqual(copiedPaths(path), [["migrator", "/opt/qmaps/"+path]]);
  for (const path of ["server/test/example.mjs", "src/app.tsx", "supabase/functions/example.ts", "server/Dockerfile"])
    assert.deepEqual(copiedPaths(path), []);
});

test("confirms matching files with an order-independent payload receipt", () => {
  const found = parseInstalledPayload(`${b}  /app/package.json\n${a}  /app/index.mjs\n`);
  const receipt = comparePayload("API", wanted, found);
  assert.equal(receipt.files, 2);
  assert.match(receipt.versioned_payload_sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(receipt, comparePayload("API", wanted, wanted));
});

test("rejects missing, extra and changed files without printing names or contents", () => {
  assert.throws(() => comparePayload("API", wanted, new Map([["/app/index.mjs", a]])), /missing 1, extra 0, changed 0/);
  assert.throws(() => comparePayload("API", wanted, new Map([...wanted, ["/app/extra.mjs", c]])), /missing 0, extra 1, changed 0/);
  assert.throws(() => comparePayload("API", wanted, new Map([...wanted, ["/app/index.mjs", c]])), /missing 0, extra 0, changed 1/);
  assert.throws(() => parseInstalledPayload(`${a}  /app/index.mjs\n${a}  /app/index.mjs`), /invalid runtime input manifest/);
  assert.throws(() => parseInstalledPayload("invalid private output"), error => !error.message.includes("private output"));
});
