import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

const [mode, ...extra] = process.argv.slice(2);
assert.ok((mode === "ready" || mode === "pending") && extra.length === 0,
  "Expected a readiness state for the disposable database");
const api = new URL(process.env.QMAPS_TEST_ORIGIN ?? "http://127.0.0.1:3102");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(api.hostname) && api.protocol === "http:" &&
  !api.username && !api.password, "A disposable loopback API is required");

async function read(path) {
  // The pre-migration container deliberately starts without waiting for a
  // passing Compose healthcheck. Poll only for its HTTP socket to bind.
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      return await fetch(new URL(path, api), { redirect: "manual", signal: AbortSignal.timeout(2000) });
    } catch {
      await setTimeout(200);
    }
  }
  throw new Error("The disposable API never opened its HTTP socket");
}

for (const path of ["/v1/health", "/v1/browser/health"]) {
  const response = await read(path);
  assert.equal(response.status, mode === "ready" ? 200 : 503, `${path} with schema ${mode}`);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json(?:\s*;|$)/i);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(JSON.stringify(body) === JSON.stringify(mode === "ready"
    ? { service: "QMAPS", database: "PostgreSQL", version: 1 }
    : { error: "Service temporairement indisponible" }), true, "Unexpected or unredacted health response");
}
console.log(`QMAPS health reports schema ${mode} through both aliases without disclosing database details`);
