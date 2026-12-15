import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("../../scripts/verify-owner-reviews-existing-session.mjs", import.meta.url));
const expectedSha = "f1e50b93e54a03ca44bc07d1c3faf3718fade740";
const previousSha = "8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396";
const placeId = "00000000-0000-4000-8000-000000000003";
const malformedSession = "synthetic-value-that-must-not-be-printed";
const publicOrigins = ["https://qmaps.ca", "https://www.qmaps.ca"];
const mirrorOrigin = "https://qmaps.takatak.ca";

function mockRequests() {
  const env = process.env;
  const account = "00000000-0000-4000-8000-000000000004";
  const releaseReads = new Map();
  const json = (data, status = 200) => Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

  globalThis.fetch = async (input, options) => {
    if (env.FIXTURE_BLOCK_ALL_READS === "true") throw new Error("Unexpected request with incomplete sessions");
    const url = new URL(input);
    if (!["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"].includes(url.origin)) throw new Error("Unexpected origin");
    if ((options.method ?? "GET") !== "GET") throw new Error("Unexpected write");
    if (url.pathname === "/api/v1/release") {
      if (options.headers.Cookie) throw new Error("Session sent to the release endpoint");
      const read = (releaseReads.get(url.origin) ?? 0) + 1;
      releaseReads.set(url.origin, read);
      const sha = read === 1 ? env.FIXTURE_FIRST_SHA : env.FIXTURE_LAST_SHA;
      return json({ sha });
    }
    if (env.FIXTURE_BLOCK_AUTHENTICATED_READS === "true") throw new Error("Unexpected authenticated read");
    if (!options.headers.Cookie) throw new Error("No fixture session");
    if (url.pathname === "/api/v1/browser/me") return json({ id: account, handle: env.QMAPS_QA_MERCHANT_HANDLE, roles: ["merchant"] });
    if (url.pathname === "/api/v1/browser/me/places") return json([{ id: env.QMAPS_QA_PLACE_ID }]);
    if (url.pathname !== `/api/v1/browser/places/${env.QMAPS_QA_PLACE_ID}/owner-reviews`) throw new Error("Unexpected path");
    return url.searchParams.get("account") === account
      ? json({ items: [], nextAfter: null })
      : json({ error: "Session modifiée" }, 409);
  };
}

function runChecker({ sha = expectedSha, first = sha, last = sha, requireAnonymous = false,
  malformed = false, origins = publicOrigins, blockAllReads = false } = {}) {
  const goodSession = "__Host-qmaps_session=" + "x".repeat(43);
  const env = {
    QMAPS_QA_EXPECTED_API_SHA: sha,
    QMAPS_QA_MERCHANT_HANDLE: "qa-merchant-fixture",
    QMAPS_QA_PLACE_ID: placeId,
    QMAPS_QA_MERCHANT_SESSIONS: JSON.stringify(Object.fromEntries(origins.map((origin, index) =>
      [origin, malformed && index === 0 ? malformedSession : goodSession]))),
    FIXTURE_FIRST_SHA: first,
    FIXTURE_LAST_SHA: last,
    FIXTURE_BLOCK_AUTHENTICATED_READS: String(requireAnonymous),
    FIXTURE_BLOCK_ALL_READS: String(blockAllReads),
  };
  const preload = "data:text/javascript," + encodeURIComponent(`(${mockRequests})();`);
  return spawnSync(process.execPath, ["--import", preload, checker], { encoding: "utf8", env });
}

test("uses the expected deployed API revision on both domains", () => {
  const { status, stdout, stderr } = runChecker();
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^PASS https:\/\/qmaps\.ca:/m);
  assert.match(stdout, /^PASS https:\/\/www\.qmaps\.ca:/m);
});

test("allows a mirror session alongside sessions for both public domains", () => {
  const { status, stdout, stderr } = runChecker({ origins: [...publicOrigins, mirrorOrigin] });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^PASS https:\/\/qmaps\.takatak\.ca:/m);
});

for (const origin of publicOrigins) {
  test(`rejects a mirror session in place of ${origin} before any requests`, () => {
    const origins = [...publicOrigins.filter(publicOrigin => publicOrigin !== origin), mirrorOrigin];
    const { status, stdout, stderr } = runChecker({ origins, blockAllReads: true });
    assert.equal(status, 1);
    assert.doesNotMatch(stderr, /Error: Unexpected request with incomplete sessions/);
    assert.match(stderr, /must cover qmaps.ca and www.qmaps.ca/);
    assert.doesNotMatch(stdout, /^PASS/m);
  });
}

test("rejects the previous API revision before sending a session", () => {
  const { status, stderr } = runChecker({ first: previousSha, requireAnonymous: true });
  assert.equal(status, 1);
  assert.match(stderr, /Unexpected API release SHA before authenticated/);
  assert.doesNotMatch(stderr, /Unexpected authenticated read/);
});

test("rejects a release change during authenticated reads", () => {
  const { status, stdout, stderr } = runChecker({ first: previousSha, sha: previousSha, last: expectedSha });
  assert.equal(status, 1);
  assert.match(stderr, /Unexpected API release SHA after authenticated/);
  assert.doesNotMatch(stdout, /^PASS/m);
});

test("requires a complete expected SHA and redacts malformed sessions", () => {
  const invalidSha = runChecker({ sha: "" });
  assert.equal(invalidSha.status, 1);
  assert.match(invalidSha.stderr, /complete expected API SHA/);
  const invalidSession = runChecker({ malformed: true });
  assert.equal(invalidSession.status, 1);
  assert.match(invalidSession.stderr, /Invalid existing session format/);
  assert.equal(invalidSession.stderr.includes(malformedSession), false);
});
