import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readLiveQaScope, readQaFixture, verifyAuthenticatedRouting } from "../../scripts/verify-authenticated-routing.mjs";

const fixture = () => ({
  QMAPS_QA_PLACE_ID: "a9bf0001-0000-4000-8000-000000000001",
  ...Object.fromEntries(["CLIENT", "OBSERVER", "MERCHANT", "ADMIN"].flatMap(role => [
    [`QMAPS_QA_${role}_HANDLE`, `qa-${role.toLowerCase()}`],
    [`QMAPS_QA_${role}_PASSWORD`, "un-mot-de-passe-fictif"],
  ])),
});

const clientFixture = () => Object.fromEntries(Object.entries(fixture()).filter(([key]) =>
  key.startsWith("QMAPS_QA_CLIENT_") || key.startsWith("QMAPS_QA_OBSERVER_")));
const clientOrigins = ["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"];
const clientRoles = {
  "qa-client": "451b0001-0000-4000-8000-000000000001",
  "qa-observer": "451b0001-0000-4000-8000-000000000002",
} as const;

const consoleStats = { api: "QMAPS", database: "PostgreSQL / PostGIS", places: 1, accounts: 2, media: 0,
  claim_decision_history_available: true, claim_rejection_reason_available: true,
  owner_transfers_available: true, owner_transfer_paging_available: true, owner_transfer_create_available: true };
const ownClaims = "/me/claims";
const approvedRow = (placeId: string) => ({
  placeId, name: "Commerce de recette", status: "approved", managementAvailable: true, createdAt: "2026-12-30T23:59:59.000Z",
});
const transferPage = "/console/owner-transfers/page";
const historyRoute = "/console/claim-decisions";
const privateReply = (data: unknown, status = 200, cache = "private, no-store") =>
  Response.json(data, { status, headers: { "Cache-Control": cache } });
const privateAnonymous = () => privateReply({ error: "Connexion requise" }, 401);
const privateContext = () => privateReply({ error: "Session modifiée" }, 409);
function emptyTransfers(cookie: string | null | undefined, target: URL, account: string) {
  if (!cookie) return privateAnonymous();
  if (target.searchParams.get("account") !== account) return privateContext();
  return privateReply({ items: [], nextCursor: null });
}
const consoleRefusal = () => Response.json({ error: "Accès propriétaire requis" }, { status: 403 });
const anonymousRefusal = () => Response.json({ error: "Connexion requise" }, { status: 401, headers: { "Cache-Control": "no-store" } });
const sessionRefusal = () => Response.json({ error: "Session expirée" }, { status: 401, headers: { "Cache-Control": "no-store" } });

type ClientList = "/me/directory-preferences" | "/me/bookmarks";
function clientRequests(failRead = false, consoleReply: (origin: string) => Response = consoleRefusal,
  clientListReply: (path: ClientList, origin: string) => unknown[] = () => [],
  revokedReply: (origin: string, handle: string) => Response = sessionRefusal,
  unexpectedContextReply: (path: ClientList, origin: string) => Response = () =>
    Response.json({ error: "Session modifiée" }, { status: 409 })) {
  const opened = new Map<string, { origin: string; handle: keyof typeof clientRoles }>();
  const revoked = new Map(opened);
  const closed: string[] = [];
  const reads: string[] = [];
  const revocationChecks: string[] = [];
  const contextChecks: string[] = [];
  let issued = 0;
  const request = vi.fn(async (url: string, options: RequestInit) => {
    const target = new URL(url);
    const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
    const headers = new Headers(options.headers);
    const cookie = headers.get("cookie");
    expect(clientOrigins).toContain(target.origin);
    expect(options.redirect).toBe("error");
    if (options.method === "POST" && path === "/accounts/login") {
      const { handle, password } = JSON.parse(String(options.body));
      expect(Object.keys(clientRoles)).toContain(handle);
      expect(password).toBe("un-mot-de-passe-fictif");
      expect(cookie).toBeNull();
      expect(headers.get("origin")).toBe(target.origin);
      const peer = handle as keyof typeof clientRoles;
      const session = "__Host-qmaps_session=" + String(++issued).padStart(43, "a");
      opened.set(session, { origin: target.origin, handle: peer });
      return Response.json({ user_id: clientRoles[peer] }, { headers: {
        "set-cookie": `${session}; Path=/; HttpOnly; Secure; SameSite=Strict`,
      } });
    }
    if (!cookie) {
      expect(options.method).toBe("GET");
      expect(path).toBe("/me/directory-preferences");
      return anonymousRefusal();
    }
    const previous = revoked.get(cookie);
    if (options.method === "GET" && path === "/me" && previous?.origin === target.origin) {
      expect(options.body).toBeUndefined();
      revocationChecks.push(`${target.origin} ${previous.handle}`);
      return revokedReply(target.origin, previous.handle);
    }
    const current = opened.get(cookie);
    expect(current?.origin).toBe(target.origin);
    if (!current) throw new Error("Unknown synthetic session");
    if (options.method === "POST" && path === "/accounts/logout") {
      expect(headers.get("origin")).toBe(target.origin);
      expect(options.body).toBeUndefined();
      closed.push(`${target.origin} ${current.handle}`);
      revoked.set(cookie, current);
      opened.delete(cookie);
      return new Response(null, { status: 204 });
    }
    expect(options.method).toBe("GET");
    expect(options.body).toBeUndefined();
    const id = clientRoles[current.handle];
    if (path === "/me") return Response.json({ id, handle: current.handle, roles: ["user"] });
    if (path === "/console") {
      reads.push(`${target.origin} ${current.handle} ${path}`);
      return consoleReply(target.origin);
    }
    if (path === "/me/directory-preferences" || path === "/me/bookmarks") {
      const account = target.searchParams.get("account");
      if (account && account !== id) {
        const peer = Object.values(clientRoles).find(other => other !== id);
        expect([...target.searchParams]).toEqual([["account", peer]]);
        contextChecks.push(`${target.origin} ${current.handle} ${path}`);
        return unexpectedContextReply(path, target.origin);
      }
      reads.push(`${target.origin} ${current.handle} ${path}`);
      expect([...target.searchParams]).toEqual([["account", id]]);
      if (failRead) return Response.json({ error: "Lecture interrompue" }, { status: 503 });
      return Response.json(clientListReply(path, target.origin));
    }
    throw new Error("Unexpected read by a customer QA session");
  });
  return { request, opened, closed, reads, revocationChecks, contextChecks };
}

const ownerQaFixture = () => Object.fromEntries(Object.entries(fixture()).filter(([key]) =>
  key.startsWith("QMAPS_QA_MERCHANT_") || key === "QMAPS_QA_PLACE_ID"));
const ownerId = "451b0001-0000-4000-8000-000000000001";
const ownerPlace = fixture().QMAPS_QA_PLACE_ID;
const privateMarker = "fixture-private-editor-value";
const ownerEditorRows = {
  profile: { name: privateMarker, description: null },
  contact: { phone: null, website: "https://example.test" },
  address: { address: privateMarker, city: "Montréal", region: null, postal_code: null, latitude: 45.55, longitude: -73.54 },
  categories: { category_ids: [ownerId], catalogue: [{ id: ownerId, slug: "test", name: "Test", icon: null }] },
  hours: { hours_json: { monday: { closed: true } }, hours: null },
  "special-hours": { special_hours: null },
  history: { founding_year: 2000, business_history: privateMarker },
  amenities: {
    attributes: { boolean: { "Has ATM": true }, single: { alcohol: "No" }, multi: { parking: ["Street"] } },
    expected: { boolean: { "Legacy value": "stored legacy type" }, single: {}, multi: {}, legacyAmenities: ["Legacy value"] },
  },
  attributes: { payment_methods: ["visa"], languages: ["fr"], accessibility: [] },
};
type OwnerSection = keyof typeof ownerEditorRows;
function ownerEditorRequests(sectionReply: (origin: string, section: OwnerSection, row: object) => Response =
  (_origin, _section, row) => Response.json(row), owned = true) {
  const opened = new Map<string, string>();
  const revoked = new Map<string, string>();
  const closed: string[] = [];
  const reads: string[] = [];
  let issued = 0;
  const request = vi.fn(async (url: string, options: RequestInit) => {
    const target = new URL(url);
    const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
    const headers = new Headers(options.headers);
    const cookie = headers.get("cookie");
    expect(clientOrigins).toContain(target.origin);
    expect(options.redirect).toBe("error");
    if (options.method === "POST" && path === "/accounts/login") {
      expect(headers.get("origin")).toBe(target.origin);
      expect(cookie).toBeNull();
      expect(JSON.parse(String(options.body)).handle).toBe("qa-merchant");
      const session = "__Host-qmaps_session=" + String(++issued).padStart(43, "a");
      opened.set(session, target.origin);
      return Response.json({ user_id: ownerId }, { headers: {
        "set-cookie": `${session}; Path=/; HttpOnly; Secure; SameSite=Strict`,
      } });
    }
    if (!cookie) {
      expect(options.method).toBe("GET");
      expect(path).toBe("/me/places");
      expect(target.search).toBe("");
      return anonymousRefusal();
    }
    if (options.method === "GET" && path === "/me" && revoked.get(cookie) === target.origin)
      return sessionRefusal();
    expect(opened.get(cookie)).toBe(target.origin);
    if (options.method === "POST" && path === "/accounts/logout") {
      expect(headers.get("origin")).toBe(target.origin);
      expect(options.body).toBeUndefined();
      closed.push(target.origin);
      revoked.set(cookie, target.origin);
      opened.delete(cookie);
      return new Response(null, { status: 204 });
    }
    expect(options.method).toBe("GET");
    expect(options.body).toBeUndefined();
    if (path === "/me") return Response.json({ id: ownerId, handle: "qa-merchant", roles: ["user"] });
    if (path === "/console") return consoleRefusal();
    if (path === `/places/${ownerPlace}/profile` && target.searchParams.get("account") !== ownerId)
      return Response.json({ error: "Session modifiée" }, { status: 409 });
    expect([...target.searchParams]).toEqual([["account", ownerId]]);
    if (path === "/me/places") return Response.json([{ id: owned ? ownerPlace : ownerId }]);
    const segment = path.split("/").at(-1) as OwnerSection;
    expect(path).toBe(`/places/${ownerPlace}/${segment}`);
    if (!Object.prototype.hasOwnProperty.call(ownerEditorRows, segment)) throw new Error("Unexpected owner editor read");
    reads.push(`${target.origin} ${segment}`);
    return sectionReply(target.origin, segment, { id: ownerPlace, ...ownerEditorRows[segment] });
  });
  return { request, opened, closed, reads };
}

describe("QMAPS authenticated release verification", () => {
  beforeEach(() => vi.stubGlobal("AbortSignal", { timeout: () => new AbortController().signal }));
  afterEach(() => vi.unstubAllGlobals());

  it("requires a dedicated handle, password and listing before contacting production", async () => {
    const request = vi.fn();
    await expect(verifyAuthenticatedRouting({ ...fixture(), QMAPS_QA_ADMIN_HANDLE: "admin-ordinaire" }, request))
      .rejects.toThrow("QMAPS_QA_ADMIN_HANDLE");
    await expect(verifyAuthenticatedRouting({ ...fixture(), QMAPS_QA_PLACE_ID: "invalid" }, request))
      .rejects.toThrow("QMAPS_QA_PLACE_ID");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { failRead: false, mirror: true },
    { failRead: false, mirror: false },
    { failRead: true, mirror: true },
  ])("reads existing QA sessions with no mutation (mirror: $mirror, failed read: $failRead)", async ({ failRead, mirror }) => {
    const { request, opened, closed, reads, contextChecks } = clientRequests(failRead);
    const env = { ...clientFixture() };
    const requestedOrigins = mirror ? clientOrigins : clientOrigins.slice(0, 2);
    for (const [index, role] of ["CLIENT", "OBSERVER"].entries()) {
      const handle = index === 0 ? "qa-client" : "qa-observer";
      const sessions = Object.fromEntries(requestedOrigins.map((origin, originIndex) => {
        const cookie = "__Host-qmaps_session=" + String(index * clientOrigins.length + originIndex + 1).padStart(43, "q");
        opened.set(cookie, { origin, handle });
        return [origin, cookie];
      }));
      delete env[`QMAPS_QA_${role}_PASSWORD`];
      env[`QMAPS_QA_${role}_SESSIONS`] = JSON.stringify(sessions);
    }
    expect(readLiveQaScope(["--live-qa", "--client-only", "--existing-sessions"])).toBe("client");
    const run = verifyAuthenticatedRouting(env, request, vi.fn(), "client", { existingSessions: true });
    if (failRead) await expect(run).rejects.toThrow("HTTP 503");
    else {
      await run;
      expect(reads).toHaveLength(6 * requestedOrigins.length);
      expect(contextChecks).toHaveLength(4 * requestedOrigins.length);
      expect(new Set(request.mock.calls.map(([url]) => new URL(url).origin))).toEqual(new Set(requestedOrigins));
    }
    expect(opened.size).toBe(2 * requestedOrigins.length);
    expect(closed).toHaveLength(0);
    expect(request.mock.calls.length).toBeGreaterThan(0);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("rejects missing or repeated existing-session cookies before any request", async () => {
    const request = vi.fn();
    const cookie = "__Host-qmaps_session=" + "a".repeat(43);
    const env = { ...clientFixture(), QMAPS_QA_CLIENT_SESSIONS: JSON.stringify(
      Object.fromEntries(clientOrigins.map(origin => [origin, cookie])),
    ) };
    await expect(verifyAuthenticatedRouting(env, request, vi.fn(), "client", { existingSessions: true }))
      .rejects.toThrow("QMAPS_QA_OBSERVER_SESSIONS");
    await expect(verifyAuthenticatedRouting({ ...env, QMAPS_QA_OBSERVER_SESSIONS: env.QMAPS_QA_CLIENT_SESSIONS },
      request, vi.fn(), "client", { existingSessions: true })).rejects.toThrow("distinctes");
    expect(request).not.toHaveBeenCalled();
  });

  it("requires the same authorized origins and no unknown origins for all existing sessions", async () => {
    const request = vi.fn();
    const cookies = (sites: string[], prefix: string) => JSON.stringify(Object.fromEntries(
      sites.map((origin, i) => [origin, "__Host-qmaps_session=" + String(i).padStart(43, prefix)]),
    ));
    const env = { ...clientFixture(),
      QMAPS_QA_CLIENT_SESSIONS: cookies(clientOrigins, "a"),
      QMAPS_QA_OBSERVER_SESSIONS: cookies(clientOrigins.slice(0, 2), "b"),
    };
    await expect(verifyAuthenticatedRouting(env, request, vi.fn(), "client", { existingSessions: true }))
      .rejects.toThrow("mêmes domaines");
    await expect(verifyAuthenticatedRouting({
      ...env, QMAPS_QA_OBSERVER_SESSIONS: cookies([...clientOrigins.slice(0, 2), "https://autre.example"], "b"),
    }, request, vi.fn(), "client", { existingSessions: true })).rejects.toThrow("QMAPS_QA_OBSERVER_SESSIONS");
    expect(request).not.toHaveBeenCalled();
  });

  it("requires independent client, observer, merchant and admin identities", () => {
    expect(() => readQaFixture({ ...fixture(), QMAPS_QA_OBSERVER_HANDLE: "qa-client" }))
      .toThrow("Quatre comptes de test distincts");
  });

  it.each([
    { scope: "client", roles: ["client", "observer"], anonymousPath: "/me/directory-preferences" },
    { scope: "merchant", roles: ["merchant"], anonymousPath: "/me/places" },
    { scope: "admin", roles: ["admin"], anonymousPath: "/console" },
  ])("refuses a mismatched $scope identity on the other domain before its protected reads", async ({
    scope, roles, anonymousPath,
  }) => {
    const env = { QMAPS_QA_PLACE_ID: ownerPlace };
    const origins = clientOrigins.slice(0, 2);
    const controlId = "74df0001-0000-4000-8000-000000000001";
    const otherId = "74df0001-0000-4000-8000-000000000002";
    const sessions = new Map<string, { origin: string; role: string; account: string }>();
    roles.forEach((role, roleIndex) => {
      const cookies = Object.fromEntries(origins.map((origin, index) => {
        const cookie = "__Host-qmaps_session=" + String(roleIndex * origins.length + index).padStart(43, "z");
        const account = roleIndex === 0 ? ownerId : controlId;
        sessions.set(cookie, { origin, role, account: index === 1 && role === roles.at(-1) ? otherId : account });
        return [origin, cookie];
      }));
      Object.assign(env, {
        [`QMAPS_QA_${role.toUpperCase()}_HANDLE`]: `qa-${role}`,
        [`QMAPS_QA_${role.toUpperCase()}_SESSIONS`]: JSON.stringify(cookies),
      });
    });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      const target = new URL(url);
      const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
      expect(options.method).toBe("GET");
      expect(options.body).toBeUndefined();
      const cookie = new Headers(options.headers).get("cookie");
      if (path === transferPage) return emptyTransfers(cookie, target, sessions.get(cookie ?? "")?.account ?? "");
      if (!cookie) return path === historyRoute ? privateAnonymous() : anonymousRefusal();
      const session = sessions.get(cookie);
      expect(session?.origin).toBe(target.origin);
      if (!session) throw new Error("Session de recette inconnue");
      const { role, account } = session;
      if (path === "/me") return Response.json({ id: account, handle: `qa-${role}`, roles: [role === "admin" ? "admin" : "user"] });
      if (path === historyRoute)
        return target.searchParams.get("account") === account ? privateReply({ account, items: [] }) : privateContext();
      if (target.searchParams.has("account") && target.searchParams.get("account") !== account)
        return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (path === "/console") return role === "admin" ? Response.json(consoleStats) : consoleRefusal();
      if (path === "/me/places") return Response.json([{ id: ownerPlace }]);
      if (path === `/places/${ownerPlace}/profile`) return Response.json({ id: ownerPlace, name: privateMarker, description: null });
      return Response.json([]);
    });
    const report = vi.fn();
    await expect(verifyAuthenticatedRouting(env, request, report, scope, { existingSessions: true }))
      .rejects.toThrow("https://www.qmaps.ca — comptes différents du domaine principal.");
    const secondDomainPaths = request.mock.calls.map(([url]) => new URL(url))
      .filter(target => target.origin === origins[1]).map(target => target.pathname);
    const anonymous = scope === "admin" ? [anonymousPath, historyRoute, transferPage] : [anonymousPath];
    expect(secondDomainPaths).toEqual([...anonymous, ...roles.map(() => "/me")].map(path => "/api/v1/browser" + path));
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toContain(origins[0]);
    expect(JSON.stringify(report.mock.calls)).not.toContain(otherId);
  });

  it("starts anonymously, refuses redirects and does not expose a failed response body", async () => {
    const request = vi.fn(async (_url: string, options: RequestInit) => {
      expect(options.redirect).toBe("error");
      expect(options.headers).not.toHaveProperty("Cookie");
      return new Response("contenu-interne-a-ne-pas-imprimer", { status: 503 });
    });
    await expect(verifyAuthenticatedRouting(fixture(), request)).rejects.toThrow(/HTTP 503, attendu 401\.$/);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "https://qmaps.ca/api/v1/browser/me/directory-preferences", expect.any(Object),
    );
  });

  it("requires a test listing for merchant verification but not for admin verification", () => {
    const env = {
      QMAPS_QA_MERCHANT_HANDLE: "qa-merchant", QMAPS_QA_MERCHANT_PASSWORD: "un-mot-de-passe-fictif",
      QMAPS_QA_ADMIN_HANDLE: "qa-admin", QMAPS_QA_ADMIN_PASSWORD: "un-mot-de-passe-fictif",
    };
    expect(Object.keys(readQaFixture(env, "admin").accounts)).toEqual(["ADMIN"]);
    expect(() => readQaFixture(env, "merchant")).toThrow("QMAPS_QA_PLACE_ID");
    expect(() => readQaFixture(env, "owner-editor")).toThrow("QMAPS_QA_PLACE_ID");
  });

  const listingReportId = "d13e0001-0000-4000-8000-000000000023";
  const adminOrigins = clientOrigins.slice(0, 2);
  const listingReceiptRoute = `/console/listing-reports/${listingReportId}/receipt`;
  const photoPageRoute = "/console/photo-reports/page";
  const adminSessions = () => ({
    QMAPS_QA_ADMIN_HANDLE: "qa-admin",
    QMAPS_QA_ADMIN_SESSIONS: JSON.stringify(Object.fromEntries(adminOrigins.map((origin, index) =>
      [origin, "__Host-qmaps_session=" + String(index + 1).padStart(43, "x")]))),
  });
  const adminModerationFixture = () => ({ ...adminSessions(), QMAPS_QA_LISTING_REPORT_ID: listingReportId });

  it.each([
    ["owner_transfer_create_available", /création de transferts/i],
    ["claim_rejection_reason_available", /refus motivé/i],
  ] as const)("requires %s before and after the admin reads", async (flag, message) => {
    const account = "abef0001-0000-4000-8000-000000000001";
    for (const unavailable of [false, undefined, "true"]) {
      for (const when of ["initial", "after queue"]) {
        let readQueue = false;
        const report = vi.fn();
        const request = async (url: string, options: RequestInit) => {
          const target = new URL(url);
          const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
          const cookie = new Headers(options.headers).get("cookie");
          expect(options.method).toBe("GET");
          expect(options.body).toBeUndefined();
          if (!cookie) return privateAnonymous();
          if (path === "/me") return Response.json({ id: account, handle: "qa-admin", roles: ["admin"] });
          if (target.searchParams.get("account") !== account) return privateContext();
          if (path === "/console") return Response.json({ ...consoleStats,
            [flag]: when === "initial" || readQueue ? unavailable : true });
          if (path === historyRoute) return privateReply({ account, items: [] });
          if (path === "/console/claims") return Response.json([]);
          expect(path).toBe(transferPage);
          readQueue = true;
          return privateReply({ items: [], nextCursor: null });
        };
        await expect(verifyAuthenticatedRouting(adminSessions(), request, report, "admin", { existingSessions: true }))
          .rejects.toThrow(message);
        expect(readQueue).toBe(when === "after queue");
        expect(report).not.toHaveBeenCalled();
      }
    }
  });

  it.each([
    "two pages", "drained", "disabled", "no paging", "missing route", "same parties", "no version",
    "unexpected data", "self approval", "too many", "short page with cursor", "invalid cursor", "repeated cursor",
    "repeated row", "out of order", "public second page", "anonymous cache", "shared refusal", "ignored context",
  ])("checks the admin transfer queue and a bounded continuation without exposing private data (%s)", async scenario => {
    const env = adminSessions();
    const sessions = JSON.parse(env.QMAPS_QA_ADMIN_SESSIONS);
    const account = "abef0001-0000-4000-8000-000000000001";
    const rows = Array.from({ length: 200 }, (_, i) => ({
      id: "acdf0001-0000-4000-8000-" + String(i).padStart(12, "0"), placeId: ownerPlace, placeName: privateMarker,
      currentOwnerId: ownerId, requestedOwnerId: clientRoles["qa-observer"], reason: i ? null : privateMarker,
      approvalAvailable: true, createdAt: "2026-12-01T00:00:00.123Z", reviewVersion: "e".repeat(64),
    }));
    const cursor = "private-cursor";
    const pages: string[] = [];
    const request = vi.fn(async (url: string, options: RequestInit) => {
      const target = new URL(url);
      const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
      const cookie = new Headers(options.headers).get("cookie");
      expect(options).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
      expect(options.body).toBeUndefined();
      if (!cookie) {
        if (path === transferPage) {
          expect(target.search).toBe("");
          pages.push("anonymous");
          if (scenario === "anonymous cache") return anonymousRefusal();
        }
        return privateAnonymous();
      }
      expect(cookie).toBe(sessions[target.origin]);
      if (path === "/me") return Response.json({ id: account, handle: "qa-admin", roles: ["admin"] });
      if (target.searchParams.get("account") !== account) {
        if (path === transferPage) {
          pages.push("refusal");
          if (scenario === "ignored context") return privateReply({ items: [], nextCursor: null });
          if (scenario === "shared refusal") return privateReply({ error: "Session modifiée" }, 409, "no-store");
        }
        return privateContext();
      }
      if (path === "/console") return Response.json({ ...consoleStats, owner_transfers_available: scenario !== "disabled",
        owner_transfer_paging_available: scenario !== "no paging" });
      if (path === historyRoute) return privateReply({ account, items: [] });
      if (path === "/console/claims") return Response.json([]);
      expect(path).toBe(transferPage);
      if (target.searchParams.has("after")) {
        expect([...target.searchParams]).toEqual([["account", account], ["after", cursor]]);
        pages.push("second");
        if (scenario === "repeated cursor") return privateReply({ items: rows.slice(100), nextCursor: cursor });
        const last = scenario === "repeated row" ? rows[0] : scenario === "out of order"
          ? { ...rows[100], createdAt: "2026-11-01T00:00:00Z" } : rows[100];
        return privateReply({ items: scenario === "drained" ? [] : [last], nextCursor: null },
          200, scenario === "public second page" ? "public, no-store" : "private, no-store");
      }
      pages.push("first");
      if (scenario === "missing route") return privateReply({ error: privateMarker }, 404);
      const row = rows[0];
      const invalid: Record<string, unknown> = {
        "same parties": { ...row, requestedOwnerId: row.currentOwnerId },
        "no version": { ...row, reviewVersion: undefined }, "unexpected data": { ...row, email: privateMarker },
        "self approval": { ...row, requestedOwnerId: account },
      };
      if (invalid[scenario]) return privateReply({ items: [invalid[scenario]], nextCursor: null });
      const size = scenario === "too many" ? 101 : scenario === "short page with cursor" ? 99 : 100;
      return privateReply({ items: rows.slice(0, size), nextCursor: scenario === "invalid cursor" ? "?" : cursor });
    });
    const report = vi.fn();
    const run = verifyAuthenticatedRouting(env, request, report, "admin", { existingSessions: true });
    if (scenario === "two pages" || scenario === "drained") {
      await run;
      expect(pages).toEqual(adminOrigins.flatMap(() => ["anonymous", "first", "second", "refusal"]));
      expect(report).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(report.mock.calls)).not.toMatch(/fixture-private|acdf0001|abef0001|private-cursor/);
    } else {
      const failure = scenario === "missing route" ? /owner-transfers\/page — HTTP 404/ :
        scenario === "ignored context" ? /HTTP 200, attendu 409/ : /transfert/i;
      await expect(run).rejects.toThrow(failure);
      expect(report).not.toHaveBeenCalled();
    }
  });

  it.each([
    "ready", "older approval", "not available", "missing route", "other account", "extra field",
    "duplicate", "too many", "half hidden", "pending", "invalid date", "wrong order", "contact",
    "missing approval", "contradictory approval", "still queued", "reason suspended", "public list", "public refusal",
    "anonymous cache", "context accepted", "unexpected refusal",
  ])("checks the reviewer's private history before confirming attribution (%s)", async scenario => {
    const account = "abef0001-0000-4000-8000-000000000001";
    const approval = { id: "ca110001-0000-4000-8000-000000000001", placeId: ownerPlace,
      placeName: privateMarker, status: "approved", reviewedAt: "2026-12-03T11:30:00.123Z" };
    const hidden = { id: "ca110002-0000-4000-8000-000000000002", placeId: null, placeName: null,
      status: "rejected", reviewedAt: "2026-12-03T11:30:00Z" };
    const env = { ...adminSessions(), QMAPS_QA_APPROVED_CLAIM_ID: approval.id };
    const sessions = JSON.parse(env.QMAPS_QA_ADMIN_SESSIONS);
    const page = Array.from({ length: 25 }, (_, i) => ({
      ...hidden, id: hidden.id.slice(0, -2) + String(i).padStart(2, "0"),
    }));
    const items: Record<string, unknown[]> = {
      "older approval": page, "too many": [approval, ...page], duplicate: [approval, approval],
      "half hidden": [approval, { ...hidden, placeName: privateMarker }],
      pending: [approval, { ...hidden, status: "pending" }], "invalid date": [{ ...approval, reviewedAt: "yesterday" }],
      "wrong order": [hidden, approval], contact: [{ ...approval, email: privateMarker }],
      "missing approval": [hidden], "contradictory approval": [{ ...approval, status: "rejected" }],
    };
    const calls: string[] = [];
    const request = vi.fn(async (url: string, options: RequestInit) => {
      const target = new URL(url);
      const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
      const cookie = new Headers(options.headers).get("cookie");
      expect(options).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
      expect(options.body).toBeUndefined();
      if (path === transferPage) return emptyTransfers(cookie, target, account);
      if (!cookie) {
        if (path !== historyRoute) return anonymousRefusal();
        expect(target.search).toBe("");
        calls.push(target.origin + " anonymous");
        return scenario === "anonymous cache" ? anonymousRefusal() : privateAnonymous();
      }
      expect(cookie).toBe(sessions[target.origin]);
      if (path === "/me") return Response.json({ id: account, handle: "qa-admin", roles: ["admin"] });
      const other = target.searchParams.get("account") !== account;
      if (path === historyRoute) {
        expect([...target.searchParams]).toEqual([["account", other ? "00000000-0000-4000-8000-000000000001" : account]]);
        calls.push(target.origin + (other ? " refusal" : " history"));
        if (other) {
          if (scenario === "context accepted") return privateReply({ account, items: [] });
          if (scenario === "public refusal") return privateReply({ error: "Session modifiée" }, 409, "no-store");
          if (scenario === "unexpected refusal") return privateReply({ error: "Autre erreur" }, 409);
          return privateContext();
        }
        if (scenario === "missing route") return privateReply({ error: privateMarker }, 404);
        return privateReply({ account: scenario === "other account" ? ownerPlace : account,
          items: items[scenario] ?? [approval, hidden], ...(scenario === "extra field" ? { notes: privateMarker } : {}) },
        200, scenario === "public list" ? "private, public, no-store" : "private, no-store");
      }
      if (other) return privateContext();
      if (path === "/console") return Response.json({ ...consoleStats, claim_decision_history_available: scenario !== "not available",
        claim_rejection_reason_available: scenario !== "reason suspended" || !calls.includes(target.origin + " refusal") });
      if (path === "/console/claims") return Response.json(scenario === "still queued" ? [{ id: hidden.id.toUpperCase(),
        placeId: ownerPlace, placeName: privateMarker, createdAt: hidden.reviewedAt, approvalAvailable: true }] : []);
      expect(path).toBe("/console/claims/" + approval.id);
      return Response.json({ id: approval.id, status: "approved", decidedByViewer: true, attributionConfirmed: true });
    });
    const report = vi.fn();
    const run = verifyAuthenticatedRouting(env, request, report, "admin-approval", { existingSessions: true });
    if (scenario === "ready" || scenario === "older approval") {
      await run;
      expect(calls).toEqual(adminOrigins.flatMap(origin =>
        [" anonymous", " history", " refusal"].map(step => origin + step)));
      expect(report).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(report.mock.calls)).not.toMatch(/fixture-private|ca110001|abef0001/);
    } else {
      const failure = scenario === "context accepted" ? /HTTP 200, attendu 409/ :
        scenario === "missing route" ? /claim-decisions — HTTP 404/ :
          scenario === "unexpected refusal" ? /contexte de compte différent/ :
            scenario === "reason suspended" ? /refus motivé/i : /historique/i;
      await expect(run).rejects.toThrow(failure);
      expect(report).not.toHaveBeenCalled();
    }
  });

  it("requires an existing admin session and exact moderation receipt ID before any request", async () => {
    expect(readLiveQaScope(["--live-qa", "--admin-moderation-only", "--existing-sessions"])).toBe("admin-moderation");
    expect(() => readLiveQaScope(["--live-qa", "--admin-moderation-only"])).toThrow();
    const request = vi.fn();
    await expect(verifyAuthenticatedRouting(adminModerationFixture(), request, vi.fn(), "admin-moderation"))
      .rejects.toThrow("sessions existantes");
    await expect(verifyAuthenticatedRouting({ ...adminModerationFixture(), QMAPS_QA_LISTING_REPORT_ID: "bad" },
      request, vi.fn(), "admin-moderation", { existingSessions: true })).rejects.toThrow("QMAPS_QA_LISTING_REPORT_ID");
    expect(request).not.toHaveBeenCalled();
  });

  const withdrawnClaimId = "a9bf0001-0000-4000-8000-000000000044";
  const withdrawalRoute = `/places/${ownerPlace}/claim/withdrawals/${withdrawnClaimId}`;
  const withdrawalCookies = Object.fromEntries(clientOrigins.map((origin, i) => [origin,
    `__Host-qmaps_session=${String(i + 1).repeat(43)}`]));
  const withdrawalFixture = () => ({
    QMAPS_QA_CLIENT_HANDLE: "qa-client",
    QMAPS_QA_CLIENT_SESSIONS: JSON.stringify(withdrawalCookies),
    QMAPS_QA_PLACE_ID: ownerPlace,
    QMAPS_QA_WITHDRAWN_CLAIM_ID: withdrawnClaimId,
  });

  it.each([
    ["missing no-store", {}, { error: "Connexion requise" }],
    ["shared cache", { "Cache-Control": "public, no-store" }, { error: "Connexion requise" }],
    ["extra field", { "Cache-Control": "no-store" }, { error: "Connexion requise", hint: privateMarker }],
  ] as const)("rejects an invalid anonymous preferences refusal (%s)", async (_scenario, headers, body) => {
    const { request } = clientRequests();
    request.mockImplementationOnce(async () => Response.json(body, { status: 401, headers }));
    await expect(verifyAuthenticatedRouting(clientFixture(), request, vi.fn(), "client")).rejects.toThrow("absence de session");
    expect(request).toHaveBeenCalledTimes(1);
  });

  const submissionId = "caa20031-0000-4000-8000-000000000002";
  const submissionFixture = {
    QMAPS_QA_MERCHANT_HANDLE: "qa-merchant",
    QMAPS_QA_MERCHANT_SESSIONS: JSON.stringify(withdrawalCookies),
    QMAPS_QA_PLACE_ID: ownerPlace,
    QMAPS_QA_CLAIM_REQUEST_ID: submissionId.toUpperCase(),
  };
  it("requires an existing merchant session and the original v4 submission reference", async () => {
    const args = ["--live-qa", "--claim-receipt-only"];
    expect(readLiveQaScope([...args, "--existing-sessions"])).toBe("claim-receipt");
    expect(() => readLiveQaScope(args)).toThrow("sessions existantes");
    const request = vi.fn();
    await expect(verifyAuthenticatedRouting(submissionFixture, request, vi.fn(), "claim-receipt")).rejects.toThrow("sessions existantes");
    for (const value of [undefined, "", submissionId + "\n", submissionId.replace("-4000", "-1000")]) {
      await expect(verifyAuthenticatedRouting({ ...submissionFixture, QMAPS_QA_CLAIM_REQUEST_ID: value },
        request, vi.fn(), "claim-receipt", { existingSessions: true })).rejects.toThrow("QMAPS_QA_CLAIM_REQUEST_ID");
    }
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["approved", null], ["missing route", /HTTP 404/], ["missing receipt", /HTTP 404/],
    ["history disabled", /suivi/], ["anonymous history public", /cache/], ["history public", /cache/],
    ["history context public", /cache/], ["history ignores context", /HTTP 200, attendu 409/],
    ["history context extra", /contexte/], ["history second unavailable", /HTTP 503/],
    ["history missing", /suivi/], ["history no right", /suivi/], ["history hidden", /suivi/],
    ["history pending", /suivi/], ["history oversized", /suivi/], ["history cursor", /suivi/],
    ["history duplicate across pages", /suivi/], ["history unordered", /suivi/], ["history row extra", /suivi/],
    ["history extra", /suivi/], ["history reason", /suivi/], ["history time", /suivi/],
    ["history withdrawn", null], ["transfer during history", /gestion actuel/],
    ["wrong reference", /reçu de dépôt/], ["pending", /reçu de dépôt/], ["unexpected fields", /reçu de dépôt/],
    ["cacheable", /cache/], ["anonymous public", /cache/], ["changed context", /contexte/],
    ["former owner", /gestion actuel/], ["transfer during receipt", /gestion actuel/], ["missing section", /HTTP 404/],
  ] as const)("checks the original claim receipt and current management using GET only (%s)", async (scenario, failure) => {
    const claim = "/places/" + ownerPlace + "/claim";
    const receipt = claim + "/receipt";
    const domains = clientOrigins.slice(0, 2);
    const seen: string[] = [];
    let transferred = false;
    const report = vi.fn();
    const request = vi.fn(async (url: string, options: RequestInit) => {
      const target = new URL(url);
      const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
      const account = target.searchParams.get("account");
      const cookie = new Headers(options.headers).get("cookie");
      const mode = target.origin === domains[1] ? scenario : "approved";
      const headers = { "Cache-Control": "private, no-store" };
      expect(domains).toContain(target.origin);
      expect(options).toMatchObject({ method: "GET", cache: "no-store", redirect: "error" });
      expect(options.body).toBeUndefined();
      if (path === ownClaims) {
        if (!cookie) {
          expect(target.search).toBe("");
          return mode === "anonymous history public" ? anonymousRefusal() : privateAnonymous();
        }
        expect(cookie).toBe(withdrawalCookies[target.origin]);
        if (account !== ownerId) {
          expect([...target.searchParams.keys()]).toEqual(["account"]);
          if (mode === "history ignores context") return privateReply({});
          if (mode === "history context public") return privateReply({}, 409, "no-store");
          if (mode === "history context extra") return privateReply({ error: "Session modifiée", name: privateMarker }, 409);
          return privateContext();
        }
        const items = Array.from({ length: 20 }, (_, i) => ({
          placeId: "30000000-0000-4000-8000-" + String(i).padStart(12, "0"),
          name: null, status: "rejected", createdAt: "2026-12-24T10:00:00Z",
        }));
        const after = items.at(-1)!.placeId;
        if (!target.searchParams.has("after")) {
          expect([...target.searchParams.keys()]).toEqual(["account"]);
          if (mode === "history oversized") items.push(items[0]);
          if (mode === "history cursor") return privateReply({ items, nextAfter: items[0].placeId });
          if (mode === "history unordered") [items[1], items[2]] = [items[2], items[1]];
          if (mode === "history withdrawn") Object.assign(items[0], { reason: "withdrawn" });
          return privateReply({ items, nextAfter: after });
        }
        expect([...target.searchParams]).toEqual([["account", ownerId], ["after", after]]);
        if (mode === "history second unavailable") return privateReply({ error: privateMarker }, 503);
        if (mode === "history missing") return privateReply({ items: [], nextAfter: null });
        if (mode === "transfer during history") transferred = true;
        const targetRow = {
          ...approvedRow(ownerPlace),
          ...(mode === "history row extra" && { contact: privateMarker }),
          ...(mode === "history time" && { createdAt: "not-a-date" }),
          ...(mode === "history pending" && { status: "pending" }),
          ...(mode === "history no right" && { managementAvailable: undefined }),
          ...(mode === "history hidden" && { name: null }),
          ...(mode === "history reason" && { reason: "withdrawn" }),
        };
        const rows = mode === "history duplicate across pages" ? [items.at(-1), targetRow] : [targetRow];
        return privateReply({ items: rows, nextAfter: null, ...(mode === "history extra" && { note: privateMarker }) },
          200, mode === "history public" ? "no-store" : "private, no-store");
      }
      if (!cookie) {
        expect(path).toBe(receipt);
        expect(target.search).toBe("");
        if (mode === "missing route") return Response.json({}, { status: 404 });
        return Response.json({ error: "Connexion requise" }, { status: 401,
          headers: mode === "anonymous public" ? { "Cache-Control": "no-store" } : headers });
      }
      expect(cookie).toBe(withdrawalCookies[target.origin]);
      if (path === "/me") return Response.json({ id: ownerId, handle: "qa-merchant", roles: ["user"],
        claim_history_available: mode !== "history disabled" });
      if (path === "/console") return consoleRefusal();
      if (path === receipt) {
        expect([...target.searchParams]).toEqual([["account", account], ["requestId", submissionId]]);
        if (account !== ownerId) return Response.json({ error: mode === "changed context" ? privateMarker : "Session modifiée" },
          { status: 409, headers });
        if (mode === "transfer during receipt") transferred = true;
        if (mode === "missing receipt") return Response.json({ error: privateMarker }, { status: 404 });
        return Response.json({ status: mode === "pending" ? "pending" : "approved",
          requestId: mode === "wrong reference" ? ownerPlace : submissionId,
          ...(mode === "unexpected fields" ? { name: privateMarker } : {}) },
        { headers: mode === "cacheable" ? { "Cache-Control": "private" } : headers });
      }
      if (account !== ownerId) return Response.json({ error: "Session modifiée" }, { status: 409, headers });
      if (path === "/me/places") return Response.json([{ id: ownerPlace }]);
      if (path === claim) return Response.json({ status: "approved", managementAvailable: mode !== "former owner" && !transferred });
      const section = path.split("/").pop() as OwnerSection;
      if (section === "attributes" && mode === "missing section") return Response.json({}, { status: 404 });
      seen.push(section);
      return Response.json({ id: ownerPlace, ...ownerEditorRows[section] });
    });
    let error: unknown;
    try { await verifyAuthenticatedRouting(submissionFixture, request, report, "claim-receipt", { existingSessions: true }); }
    catch (caught) { error = caught; }
    if (failure) expect(String(error)).toMatch(failure);
    else {
      expect(error).toBeUndefined();
      expect(seen).toEqual(domains.flatMap(() => Object.keys(ownerEditorRows)));
      expect(request.mock.calls.filter(([url]) => url.includes(ownClaims))).toHaveLength(8);
    }
    expect(report).toHaveBeenCalledTimes(failure ? 1 : 2);
    const output = String(error) + report.mock.calls.flat().join(" ");
    for (const value of [privateMarker, ownerId, ownerPlace, submissionId, ...Object.values(withdrawalCookies)])
      expect(output).not.toContain(value);
  });

  it("requires the exact listing, withdrawn claim and existing client sessions before any request", async () => {
    expect(readLiveQaScope(["--live-qa", "--claim-withdrawal-only", "--existing-sessions"])).toBe("claim-withdrawal");
    expect(() => readLiveQaScope(["--live-qa", "--claim-withdrawal-only"])).toThrow("sessions existantes");
    const request = vi.fn();
    const env = withdrawalFixture();
    await expect(verifyAuthenticatedRouting(env, request, vi.fn(), "claim-withdrawal"))
      .rejects.toThrow("sessions existantes");
    for (const key of ["QMAPS_QA_PLACE_ID", "QMAPS_QA_WITHDRAWN_CLAIM_ID"] as const) {
      for (const value of [undefined, "uuid-invalide", `${env[key]}\n`]) {
        await expect(verifyAuthenticatedRouting({ ...env, [key]: value }, request, vi.fn(), "claim-withdrawal",
          { existingSessions: true })).rejects.toThrow(key);
      }
    }
    for (const value of ["", submissionId.replace("-4000-", "-1000-"), submissionId + "\n"]) {
      await expect(verifyAuthenticatedRouting({ ...env, QMAPS_QA_WITHDRAWN_REQUEST_ID: value }, request, vi.fn(),
        "claim-withdrawal", { existingSessions: true })).rejects.toThrow("QMAPS_QA_WITHDRAWN_REQUEST_ID");
    }
    const incompleteCookies = JSON.stringify({ [clientOrigins[0]]: withdrawalCookies[clientOrigins[0]] });
    await expect(verifyAuthenticatedRouting({ ...env, QMAPS_QA_CLIENT_SESSIONS: incompleteCookies }, request, vi.fn(),
      "claim-withdrawal", { existingSessions: true })).rejects.toThrow("QMAPS_QA_CLIENT_SESSIONS");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["exact", ""], ["wrong place", "Reçu exact de retrait"], ["wrong claim", "Reçu exact de retrait"],
    ["wrong account", "Reçu exact de retrait"], ["pending", "Reçu exact de retrait"], ["extra field", "Reçu exact de retrait"],
    ["old API", "/places/{id}/claim/withdrawals/{id} — HTTP 404"], ["shared cache", "réponse privée"],
    ["missing private", "réponse privée"], ["public directive", "réponse privée"], ["context accepted", "attendu 409"],
    ["different session account", "comptes différents du domaine principal"],
    ["anonymous unavailable", "HTTP 404"], ["anonymous not private", "absence de session"],
    ["original withdrawn", ""], ["original missing", "HTTP 404"], ["original replaced", "reçu de dépôt"],
    ["original approved", "reçu de dépôt"], ["original rejected", "reçu de dépôt"],
    ["original cacheable", "cache"], ["original wrong context", "contexte"],
    ["original unlinked", "Reçu exact de retrait"], ["original mismatch", "Reçu exact de retrait"],
    ["original crossed", "HTTP 404"],
  ])("verifies the exact withdrawn receipt for the same applicant on both domains (%s)", async (scenario, failure) => {
    const account = clientRoles["qa-client"];
    const other = clientRoles["qa-observer"];
    const receipt = { account, placeId: ownerPlace, claimId: withdrawnClaimId, status: "withdrawn" };
    const privateHeaders = { "Cache-Control": "private, no-store" };
    const request = vi.fn(async (url: string, options: RequestInit) => {
      const target = new URL(url);
      const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
      const cookie = new Headers(options.headers).get("cookie");
      expect(clientOrigins.slice(0, 2)).toContain(target.origin);
      expect(options).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
      expect(options.body).toBeUndefined();
      const original = `/places/${ownerPlace}/claim/receipt`;
      if (!cookie) {
        if (path !== withdrawalRoute && path !== original) return anonymousRefusal();
        expect(target.search).toBe("");
        if (scenario === "anonymous unavailable") return Response.json({}, { status: 404 });
        return scenario === "anonymous not private" ? anonymousRefusal() :
          Response.json({ error: "Connexion requise" }, { status: 401, headers: privateHeaders });
      }
      expect(cookie).toBe(withdrawalCookies[target.origin]);
      if (path === original) {
        expect(target.searchParams.get("requestId")).toBe(submissionId);
        if (target.searchParams.get("account") !== account)
          return Response.json({ error: scenario === "original wrong context" ? privateMarker : "Session modifiée" },
            { status: 409, headers: privateHeaders });
        if (scenario === "original missing") return Response.json({}, { status: 404 });
        return Response.json({
          requestId: scenario === "original replaced" ? withdrawnClaimId : submissionId,
          status: scenario === "original approved" ? "approved" : "rejected",
          ...(["original rejected", "original approved"].includes(scenario) ? {} : { reason: "withdrawn" }),
        }, { headers: scenario === "original cacheable" ? {} : privateHeaders });
      }
      if (path === "/me") return Response.json({ id: scenario === "different session account" &&
        target.origin === clientOrigins[1] ? other : account, handle: "qa-client", roles: ["user"] });
      expect(path).toBe(withdrawalRoute);
      const boundAccount = target.searchParams.get("account");
      expect([...target.searchParams]).toEqual([["account", boundAccount],
        ...(withSubmission ? [["requestId", submissionId]] : [])]);
      if (boundAccount !== account && scenario !== "context accepted") {
        expect(boundAccount).toBe("00000000-0000-4000-8000-000000000001");
        return Response.json({ error: "Session modifiée" }, { status: 409, headers: privateHeaders });
      }
      if (scenario === "old API" || scenario === "original crossed")
        return Response.json({ error: privateMarker }, { status: 404, headers: privateHeaders });
      return Response.json({ ...receipt,
        ...(withSubmission && scenario !== "original unlinked"
          ? { requestId: scenario === "original mismatch" ? withdrawnClaimId : submissionId } : {}),
        account: scenario === "wrong account" ? other : account,
        placeId: scenario === "wrong place" ? other : ownerPlace,
        claimId: scenario === "wrong claim" ? other : withdrawnClaimId,
        status: scenario === "pending" ? "pending" : "withdrawn",
        ...(scenario === "extra field" ? { secret: privateMarker } : {}),
      }, { headers: {
        "Cache-Control": scenario === "shared cache" ? "private, max-age=60" : scenario === "missing private" ? "no-store" :
          scenario === "public directive" ? "public, private, no-store" : "private, no-store",
      } });
    });
    const report = vi.fn();
    const withSubmission = scenario.startsWith("original ");
    const env = { ...withdrawalFixture(), ...(withSubmission ? { QMAPS_QA_WITHDRAWN_REQUEST_ID: submissionId.toUpperCase() } : {}) };
    const run = verifyAuthenticatedRouting(env, request, report, "claim-withdrawal", { existingSessions: true });
    let outcome = "";
    if (failure) {
      await expect(run.catch((error: Error) => { outcome = error.message; throw error; })).rejects.toThrow(failure);
    } else {
      await run;
      expect(report).toHaveBeenCalledTimes(2);
      expect(request.mock.calls.filter(([url]) => url.includes(withdrawalRoute))).toHaveLength(6);
      expect(request.mock.calls.filter(([url]) => url.includes("/claim/receipt"))).toHaveLength(withSubmission ? 6 : 0);
    }
    if (scenario === "different session account")
      expect(request.mock.calls.filter(([url]) => url.startsWith(clientOrigins[1]) && url.includes(withdrawalRoute + "?"))).toHaveLength(0);
    const diagnostics = report.mock.calls.flat().join(" ") + outcome;
    for (const value of [privateMarker, account, ownerPlace, withdrawnClaimId, submissionId, ...Object.values(withdrawalCookies)])
      expect(diagnostics).not.toContain(value);
  });

  it.each(["ready", "old photo route", "shared photo cache", "wrong receipt", "different reviewer", "context accepted",
    "unavailable receipt", "empty receipt"])("verifies moderation reads for the same admin (%s)", async scenario => {
    const env = adminModerationFixture();
    const cookies = JSON.parse(env.QMAPS_QA_ADMIN_SESSIONS) as Record<string, string>;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      const target = new URL(url);
      const cookie = new Headers(options.headers).get("cookie");
      const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
      expect(options).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
      expect(options.body).toBeUndefined();
      expect(adminOrigins).toContain(target.origin);
      if (!cookie) return anonymousRefusal();
      expect(cookie).toBe(cookies[target.origin]);
      if (path === "/me") return Response.json({ id: ownerId, handle: "qa-admin", roles: ["admin"] });
      expect([listingReceiptRoute, photoPageRoute]).toContain(path);
      const account = target.searchParams.get("account");
      const privateHeaders = { "Cache-Control": "private, no-store" };
      if (account !== ownerId && scenario !== "context accepted")
        return Response.json({ error: "Session modifiée" }, { status: 409, headers: privateHeaders });
      if (path === photoPageRoute)
        return Response.json(scenario === "old photo route" ? [] : {
          items: [{ id: ownerPlace, name: privateMarker, reports: 2 }], nextCursor: null,
        }, { headers: scenario === "shared photo cache" ? { "Cache-Control": "no-store" } : privateHeaders });
      if (scenario === "unavailable receipt") return Response.json({ error: "Introuvable" }, { status: 404, headers: privateHeaders });
      return Response.json(scenario === "empty receipt" ? null : {
        account: scenario === "different reviewer" ? ownerPlace : ownerId,
        reportId: scenario === "wrong receipt" ? ownerPlace : listingReportId, decision: "hide", reviewedAt: "2026-12-15T12:00:00.123456Z",
      }, { headers: privateHeaders });
    });
    const report = vi.fn();
    const run = verifyAuthenticatedRouting(env, request, report, "admin-moderation", { existingSessions: true });
    if (scenario === "ready") {
      await run;
      expect(report).toHaveBeenCalledTimes(adminOrigins.length);
      expect(request.mock.calls.filter(([url]) => url.includes(listingReceiptRoute))).toHaveLength(4);
      expect(request.mock.calls.filter(([url]) => url.includes(photoPageRoute) && url.includes("?account="))).toHaveLength(4);
    } else {
      const failure = scenario === "old photo route" ? "Page de photos signalées inattendue" :
        scenario === "shared photo cache" ? "réponse privée" :
        scenario === "context accepted" ? "attendu 409" :
        scenario === "unavailable receipt" ? "/console/listing-reports/{id}/receipt — HTTP 404" : "Reçu exact de modération";
      await expect(run).rejects.toThrow(failure);
      expect(report).not.toHaveBeenCalled();
    }
    expect(JSON.stringify(report.mock.calls)).not.toContain(privateMarker);
    expect(JSON.stringify(report.mock.calls)).not.toContain(listingReportId);
  });

  it("requires an exact approved-claim reference before opening an administrator session", async () => {
    const request = vi.fn();
    for (const value of [undefined, "not-a-uuid"]) {
      await expect(verifyAuthenticatedRouting({ ...fixture(), QMAPS_QA_APPROVED_CLAIM_ID: value }, request, vi.fn(), "admin-approval"))
        .rejects.toThrow("QMAPS_QA_APPROVED_CLAIM_ID");
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("requires a single explicit live role and cannot select the write-capable full scope from the CLI", () => {
    expect(readLiveQaScope(["--live-qa", "--client-only"])).toBe("client");
    expect(readLiveQaScope(["--live-qa", "--merchant-only"])).toBe("merchant");
    expect(readLiveQaScope(["--live-qa", "--owner-editor-only"])).toBe("owner-editor");
    expect(readLiveQaScope(["--live-qa", "--admin-only"])).toBe("admin");
    expect(readLiveQaScope(["--live-qa", "--admin-approval-only"])).toBe("admin-approval");
    expect(readLiveQaScope(["--live-qa", "--approved-claim-only"])).toBe("approved-claim");
    for (const args of [[], ["--live-qa"], ["--client-only"], ["--live-qa", "--full"],
      ["--client-only", "--live-qa"], ["--live-qa", "--client-only", "--admin-only"]]) {
      expect(() => readLiveQaScope(args)).toThrow();
    }
  });

  it("refuses the former live invocation before contacting the API, even with full fixture credentials", () => {
    const endpoint = resolve(process.cwd(), "scripts/verify-authenticated-routing.mjs");
    const marker = "QA_NETWORK_MUST_NOT_BE_CALLED";
    const trap = "data:text/javascript," + encodeURIComponent(
      `globalThis.fetch = async () => { process.stderr.write(${JSON.stringify(marker)}); throw new Error("network blocked by test"); };`,
    );
    const result = spawnSync(process.execPath, ["--import", trap, endpoint, "--live-qa"], {
      encoding: "utf8", timeout: 5_000, env: fixture(),
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain(marker);
    expect(result.stderr).toContain("--client-only");
  });

  it("validates two distinct customer accounts without reading a listing fixture", async () => {
    const env = clientFixture();
    expect(Object.keys(readQaFixture(env, "client").accounts)).toEqual(["CLIENT", "OBSERVER"]);
    expect(readQaFixture(env, "client").placeId).toBeUndefined();
    const request = vi.fn();
    await expect(verifyAuthenticatedRouting({ ...env, QMAPS_QA_OBSERVER_HANDLE: "qa-client" }, request, vi.fn(), "client"))
      .rejects.toThrow(/distinct/i);
    expect(request).not.toHaveBeenCalled();
  });

  it("uses only account-scoped reads for two clients and closes all six separate sessions", async () => {
    const { request, opened, closed, reads, revocationChecks, contextChecks } = clientRequests();
    await verifyAuthenticatedRouting(clientFixture(), request, vi.fn(), "client");
    const pairs = clientOrigins.flatMap(origin => Object.keys(clientRoles).map(handle => `${origin} ${handle}`));
    expect([...closed].sort()).toEqual([...pairs].sort());
    expect([...revocationChecks].sort()).toEqual([...pairs].sort());
    expect(opened.size).toBe(0);
    expect([...reads].sort()).toEqual(pairs.flatMap(pair =>
      ["/me/directory-preferences", "/me/bookmarks", "/console"].map(path => pair + " " + path)).sort());
    expect([...contextChecks].sort()).toEqual(pairs.flatMap(pair =>
      ["/me/directory-preferences", "/me/bookmarks"].map(path => pair + " " + path)).sort());
    expect(request.mock.calls.filter(([, options]) => options.method !== "GET").map(([url, options]) =>
      `${options.method} ${new URL(url).pathname}`).sort()).toEqual([
      ...Array.from({ length: 6 }, () => "POST /api/v1/browser/accounts/login"),
      ...Array.from({ length: 6 }, () => "POST /api/v1/browser/accounts/logout"),
    ]);
  });

  it.each([
    ["le cookie encore accepté", () => Response.json({ handle: "fixture-private-session" })],
    ["un 401 HTML", () => new Response("fixture-private-session", { status: 401, headers: { "Cache-Control": "no-store" } })],
    ["un 401 JSON étranger", () => Response.json({ error: "fixture-private-session" }, { status: 401, headers: { "Cache-Control": "no-store" } })],
    ["un 401 anonyme", () => Response.json({ error: "Connexion requise" }, { status: 401, headers: { "Cache-Control": "no-store" } })],
    ["un 401 sans directive no-store", () => Response.json({ error: "Session expirée" }, { status: 401 })],
  ] as const)("refuse de certifier la déconnexion avec %s après le 204", async (_case, reply) => {
    const { request, closed, revocationChecks } = clientRequests(false, consoleRefusal, undefined,
      (origin, handle) => origin === clientOrigins[1] && handle === "qa-observer" ? reply() : sessionRefusal());
    const report = vi.fn();
    const verification = verifyAuthenticatedRouting(clientFixture(), request, report, "client");
    await expect(verification).rejects.toThrow("Révocation non confirmée pour 1 session(s) de recette.");
    expect(revocationChecks).toHaveLength(6);
    expect(closed).toHaveLength(6);
    expect(report.mock.calls.flat().join(" ")).not.toContain("fixture-private-session");
  });

  const visit = (index: number, dismissed = false) => ({
    id: `a9bf0001-0000-4000-8000-${String(index).padStart(12, "0")}`, city: null, dismissed, category_ids: [],
  });
  const visits = Array.from({ length: 25 }, (_, i) => visit(i + 1));

  it("allows 25 visits plus independent redacted dismissals in the same list", async () => {
    const { request, closed } = clientRequests(false, consoleRefusal, path => path === "/me/directory-preferences"
      ? [...visits, ...Array.from({ length: 32 }, (_, i) => visit(i + 26, true))] : []);
    const report = vi.fn();
    await verifyAuthenticatedRouting(clientFixture(), request, report, "client");
    expect(report).toHaveBeenCalledTimes(3);
    expect(closed).toHaveLength(6);
  });

  it.each([
    ["a 26th visible visit", [...visits, visit(26)]],
    ["a repeated visit", [visit(1), visit(1)]],
    ["a repeated dismissal", [visit(1, true), visit(1, true)]],
    ["a dismissal followed by the same visit", [visit(1, true), { ...visit(1), id: visit(1).id.toUpperCase() }]],
  ] as const)("refuses to certify %s across preference rows", async (_scenario, rows) => {
    const { request, opened, closed } = clientRequests(false, consoleRefusal, (path, origin) =>
      path === "/me/directory-preferences" && origin === clientOrigins[1] ? [...rows] : []);
    const report = vi.fn();
    await expect(verifyAuthenticatedRouting(clientFixture(), request, report, "client"))
      .rejects.toThrow("liste inattendue (/me/directory-preferences)");
    expect(report).toHaveBeenCalledTimes(1);
    expect(opened.size).toBe(0);
    expect(closed).toHaveLength(4);
  });

  it("accepts real preference and bookmark row shapes, including a nullable city and empty category list", async () => {
    const id = fixture().QMAPS_QA_PLACE_ID;
    const category = "1e680001-0000-4000-8000-000000000001";
    const { request, opened, closed } = clientRequests(false, consoleRefusal, path => path === "/me/bookmarks"
      ? [{ id, name: "Commerce de recette", city: null }]
      : [{ id, city: "Montréal", dismissed: false, category_ids: [category] },
        { id: category, city: null, dismissed: true, category_ids: [] }]);
    const report = vi.fn();
    await verifyAuthenticatedRouting(clientFixture(), request, report, "client");
    expect(report).toHaveBeenCalledTimes(3);
    expect(opened.size).toBe(0);
    expect(closed).toHaveLength(6);
  });

  it.each([
    ["/me/directory-preferences", [{ id: "a9bf0001-0000-4000-8000-000000000001", city: null, dismissed: "false", category_ids: [] }]],
    ["/me/directory-preferences", [{ id: "a9bf0001-0000-4000-8000-000000000001", city: null, dismissed: true, category_ids: ["invalid"] }]],
    ["/me/directory-preferences", [{ id: "a9bf0001-0000-4000-8000-000000000001", city: null, dismissed: false, category_ids: [], fixtureAccount: privateMarker }]],
    ["/me/directory-preferences", [{ id: "a9bf0001-0000-4000-8000-000000000001", city: "Montréal", dismissed: true, category_ids: [] }]],
    ["/me/directory-preferences", [{ id: "a9bf0001-0000-4000-8000-000000000001", city: null, dismissed: true, category_ids: [ownerId] }]],
    ["/me/bookmarks", [null]],
    ["/me/bookmarks", [{ id: "a9bf0001-0000-4000-8000-000000000001", city: "Montréal" }]],
  ] as const)("does not certify an incompatible %s row and still closes every session", async (brokenPath, brokenData) => {
    const { request, opened, closed } = clientRequests(false, consoleRefusal, (path, origin) =>
      path === brokenPath && origin === clientOrigins[2] ? [...brokenData] : []);
    const report = vi.fn();
    await expect(verifyAuthenticatedRouting(clientFixture(), request, report, "client"))
      .rejects.toThrow(`liste inattendue (${brokenPath})`);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls.flat().join(" ")).not.toContain(privateMarker);
    expect(opened.size).toBe(0);
    expect(closed).toHaveLength(6);
  });

  it.each(["/me/directory-preferences", "/me/bookmarks"] as const)(
    "does not certify %s when the service accepts the other fixture account context", async brokenPath => {
      const { request, opened, closed } = clientRequests(false, consoleRefusal, undefined, undefined, (path, origin) =>
        path === brokenPath && origin === clientOrigins[2]
          ? Response.json([])
          : Response.json({ error: "Session modifiée" }, { status: 409 }));
      await expect(verifyAuthenticatedRouting(clientFixture(), request, vi.fn(), "client"))
        .rejects.toThrow(/HTTP 200, attendu 409/);
      expect(closed).toHaveLength(6);
      expect(opened.size).toBe(0);
    },
  );

  it("rejects a different JSON response to an unexpected client account context", async () => {
    const { request, opened, closed } = clientRequests(false, consoleRefusal, undefined, undefined, () =>
      Response.json({ error: "Session modifiée", hint: "test fixture" }, { status: 409 }));
    await expect(verifyAuthenticatedRouting(clientFixture(), request, vi.fn(), "client"))
      .rejects.toThrow("refus du contexte de compte différent");
    expect(closed).toHaveLength(2);
    expect(opened.size).toBe(0);
  });

  it("still closes every issued customer session on a failed preferences read", async () => {
    const { request, opened, closed } = clientRequests(true);
    await expect(verifyAuthenticatedRouting(clientFixture(), request, vi.fn(), "client")).rejects.toThrow(/HTTP 503/);
    const signedIn = request.mock.calls.filter(([url]) => url.endsWith("/accounts/login")).length;
    expect(signedIn).toBeGreaterThan(0);
    expect(closed).toHaveLength(signedIn);
    expect(opened.size).toBe(0);
  });

  it.each([
    ["HTML 403", () => new Response("<html>fixture-private-error</html>", { status: 403, headers: { "content-type": "text/html" } }), /Réponse JSON requise/],
    ["unrelated JSON 403", () => Response.json({ error: "fixture-private-error" }, { status: 403 }), /refus de la console/],
  ] as const)("rejects a %s that is not a QMAPS console denial and closes all sessions", async (_name, otherReply, failure) => {
    const { request, opened, closed } = clientRequests(false, origin =>
      origin === clientOrigins[2] ? otherReply() : consoleRefusal());
    const report = vi.fn();
    await expect(verifyAuthenticatedRouting(clientFixture(), request, report, "client")).rejects.toThrow(failure);
    expect(closed).toHaveLength(6);
    expect(opened.size).toBe(0);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls.flat().join(" ")).not.toContain("fixture-private-error");
  });

  it("reads all nine sections of one owned listing on each domain and closes each session without business writes", async () => {
    const { request, opened, closed, reads } = ownerEditorRequests();
    const report = vi.fn();
    await verifyAuthenticatedRouting(ownerQaFixture(), request, report, "owner-editor");
    expect(reads).toEqual(clientOrigins.flatMap(origin => Object.keys(ownerEditorRows).map(section => `${origin} ${section}`)));
    expect(closed).toEqual(clientOrigins);
    expect(opened.size).toBe(0);
    expect(request.mock.calls.filter(([, options]) => options.method !== "GET").map(([url, options]) =>
      `${options.method} ${new URL(url).pathname}`).sort()).toEqual([
      ...clientOrigins.map(() => "POST /api/v1/browser/accounts/login"),
      ...clientOrigins.map(() => "POST /api/v1/browser/accounts/logout"),
    ]);
    expect(report).toHaveBeenCalledTimes(3);
    const messages = report.mock.calls.flat().join(" ");
    expect(messages).toContain("neuf sections propriétaires relues sur la même fiche");
    for (const secret of [ownerPlace, ownerId, privateMarker, "qa-merchant", "__Host-qmaps_session"])
      expect(messages).not.toContain(secret);
  });

  it("cannot read a listing section without current proof the merchant owns that exact listing", async () => {
    const { request, opened, closed, reads } = ownerEditorRequests(undefined, false);
    await expect(verifyAuthenticatedRouting(ownerQaFixture(), request, vi.fn(), "owner-editor"))
      .rejects.toThrow(/ne possède pas la fiche configurée/);
    expect(reads).toEqual([]);
    expect(closed).toEqual([clientOrigins[0]]);
    expect(opened.size).toBe(0);
  });

  it("certifies the existing read contract for inherited null entries inside owner attribute lists", async () => {
    const { request, closed, opened } = ownerEditorRequests((_origin, section, row) => Response.json(section === "attributes"
      ? { ...row, payment_methods: ["Espèces", null], languages: [null, "Français"], accessibility: [null] }
      : row));
    const report = vi.fn();
    await verifyAuthenticatedRouting(ownerQaFixture(), request, report, "owner-editor");
    expect(report).toHaveBeenCalledTimes(3);
    expect(closed).toEqual(clientOrigins);
    expect(opened.size).toBe(0);
  });

  it("confirms the exact owner section when it includes an assigned inactive category", async () => {
    const { request, closed } = ownerEditorRequests((_origin, section, row) => Response.json(section === "categories"
      ? { ...row, catalogue: [], inactive_assigned: [{ id: ownerId, name: "Ancienne catégorie" }] }
      : row));
    await verifyAuthenticatedRouting(ownerQaFixture(), request, vi.fn(), "owner-editor");
    expect(closed).toEqual(clientOrigins);
  });

  it.each([
    ["wrong subject", "history", (row: object) => Response.json({ ...row, id: ownerId }), /section history/],
    ["wrong shape", "attributes", (row: object) => Response.json({ ...row, languages: privateMarker }), /section attributes/],
    ["null array", "attributes", (row: object) => Response.json({ ...row, languages: null }), /section attributes/],
    ["wrong array member", "attributes", (row: object) => Response.json({ ...row, languages: [true, null] }), /section attributes/],
    ["extra field", "contact", (row: object) => Response.json({ ...row, marker: privateMarker }), /section contact/],
    ["unassigned inactive category", "categories", (row: object) => Response.json({
      ...row, inactive_assigned: [{ id: ownerPlace, name: privateMarker }],
    }), /section categories/],
    ["missing hours data", "special-hours", () => Response.json({ id: ownerPlace }), /section special-hours/],
    ["legacy API", "hours", () => Response.json({ error: privateMarker }, { status: 404 }), /places\/\{id\}\/hours — HTTP 404/],
  ] as const)("rejects %s, redacts diagnostics and logs out after failure on the last proxy", async (_name, section, reply, failure) => {
    const { request, opened, closed } = ownerEditorRequests((origin, current, row) =>
      origin === clientOrigins[2] && current === section ? reply(row) : Response.json(row));
    const report = vi.fn();
    const verification = verifyAuthenticatedRouting(ownerQaFixture(), request, report, "owner-editor");
    await expect(verification).rejects.toThrow(failure);
    const message = await verification.catch(error => error.message);
    for (const secret of [ownerPlace, ownerId, privateMarker]) expect(message).not.toContain(secret);
    expect(report).toHaveBeenCalledTimes(2);
    expect(closed).toEqual(clientOrigins);
    expect(opened.size).toBe(0);
  });

  it.each([
    ["merchant", "nominal"], ["merchant", "approved claim"], ["merchant", "transfer during console refusal"], ["merchant", "pending claim"],
    ["merchant", "former owner"], ["merchant", "missing management flag"], ["merchant", "extra claim field"],
    ["merchant", "ignored claim context"], ["merchant", "extra claim refusal field"], ["admin", "nominal"], ["merchant", "missing profile"],
    ["merchant", "wrong profile ID"], ["merchant", "ignored expected account"], ["merchant", "empty denial"],
    ["admin", "marker without counts"], ["admin", "invalid count"], ["admin", "wrong database"],
    ["admin", "exact approval receipt"], ["admin", "wrong receipt ID"], ["admin", "rejected receipt"],
    ["admin", "different reviewer"], ["admin", "ownership transferred"], ["admin", "extra private field"], ["admin", "missing receipt"],
    ["admin", "missing claim queue"], ["admin", "invalid claim queue"],
    ["admin", "approved still pending"], ["admin", "invalid review version"], ["admin", "transfer during queue"], ["admin", "transfer during paging"],
    ["admin", "ignored console context"], ["admin", "ignored claim queue context"],
    ["admin", "ignored approval receipt context"], ["admin", "extra context refusal field"],
  ] as const)("verifies %s without data writes (%s)", async (scope, scenario) => {
    const key = `QMAPS_QA_${scope.toUpperCase()}`;
    const placeId = fixture().QMAPS_QA_PLACE_ID;
    const claimId = "aaaf1000-0000-4000-8000-000000000001";
    const checkAdminReceipt = ["exact approval receipt", "wrong receipt ID", "rejected receipt", "different reviewer",
      "ownership transferred", "extra private field", "missing receipt", "ignored approval receipt context", "approved still pending",
      "transfer during queue", "transfer during paging"].includes(scenario);
    const handle = `qa-${scope}`;
    const env = { [`${key}_HANDLE`]: handle, [`${key}_PASSWORD`]: "un-mot-de-passe-fictif",
      ...(scope === "merchant" ? { QMAPS_QA_PLACE_ID: placeId } : {}),
      ...(checkAdminReceipt ? { QMAPS_QA_APPROVED_CLAIM_ID: claimId } : {}) };
    const id = "451b0001-0000-4000-8000-000000000001";
    const cookie = "__Host-qmaps_session=" + "a".repeat(43);
    const revoked = new Set<string>();
    let transferred = false;
    const report = vi.fn();
    const request = vi.fn(async (url: string, options: RequestInit) => {
      const target = new URL(url);
      const path = target.pathname.replace(/^\/api\/v1\/browser/, "");
      const currentCookie = (options.headers as Record<string, string>).Cookie;
      if (path === "/accounts/login" && options.method === "POST") {
        expect(JSON.parse(String(options.body)).handle).toBe(handle);
        return Response.json({ user_id: id }, { headers: {
          "set-cookie": `${cookie}; Path=/; HttpOnly; Secure; SameSite=Strict`,
        } });
      }
      if (path === "/accounts/logout" && options.method === "POST") {
        expect(currentCookie).toBe(cookie);
        revoked.add(target.origin);
        return new Response(null, { status: 204 });
      }
      expect(options.method).toBe("GET");
      if (path === ownClaims && scope === "merchant") {
        if (!currentCookie) return privateAnonymous();
        if (target.searchParams.get("account") !== id) return privateContext();
        return privateReply({ items: [approvedRow(placeId)], nextAfter: null });
      }
      if (path === "/me/places" && scope === "merchant") {
        return currentCookie ? Response.json([{ id: placeId }]) : anonymousRefusal();
      }
      if (path === `/places/${placeId}/profile` && currentCookie === cookie && scope === "merchant") {
        const requested = target.searchParams.get("account");
        expect(requested).toMatch(/^[\da-f-]{36}$/);
        expect([...target.searchParams.keys()]).toEqual(["account"]);
        if (requested !== id && scenario !== "ignored expected account")
          return Response.json({ error: "Session modifiée" }, { status: 409 });
        if (scenario === "missing profile") return Response.json({ error: "Introuvable" }, { status: 404 });
        return Response.json({ id: scenario === "wrong profile ID" ? id : placeId, name: "Fiche de recette", description: null });
      }
      if (path === `/places/${placeId}/claim` && currentCookie === cookie) {
        const receipt = { status: scenario === "pending claim" ? "pending" : "approved",
          managementAvailable: scenario !== "former owner" && !transferred,
          ...(scenario === "extra claim field" ? { placeId: id } : {}) };
        if (target.searchParams.get("account") !== id) {
          expect([...target.searchParams]).toEqual([["account", "00000000-0000-4000-8000-000000000001"]]);
          if (scenario === "ignored claim context") return Response.json(receipt);
          return Response.json({ error: "Session modifiée",
            ...(scenario === "extra claim refusal field" ? { context: "unexpected" } : {}),
          }, { status: 409 });
        }
        expect([...target.searchParams]).toEqual([["account", id]]);
        if (scenario === "missing management flag") return Response.json({ status: "approved" });
        return Response.json(receipt);
      }
      const adminAccount = target.searchParams.get("account");
      if (path === transferPage && scope === "admin") {
        if (currentCookie && adminAccount === id && scenario === "transfer during paging") transferred = true;
        return emptyTransfers(currentCookie, target, id);
      }
      if (path === historyRoute && scope === "admin") {
        if (!currentCookie) return privateAnonymous();
        if (adminAccount !== id) return privateContext();
        return privateReply({ account: id, items: checkAdminReceipt ? [{
          id: claimId, placeId, placeName: "Fiche de recette", status: "approved", reviewedAt: "2026-12-03T00:00:00Z",
        }] : [] });
      }
      if (currentCookie === cookie && scope === "admin" && adminAccount && adminAccount !== id &&
          (path === "/console" || path === "/console/claims" || path === `/console/claims/${claimId}`)) {
        expect([...target.searchParams]).toEqual([["account", "00000000-0000-4000-8000-000000000001"]]);
        if (scenario === "ignored console context" && path === "/console") return Response.json(consoleStats);
        if (scenario === "ignored claim queue context" && path === "/console/claims") return Response.json([]);
        if (scenario === "ignored approval receipt context" && path === `/console/claims/${claimId}`)
          return Response.json({ id: claimId, status: "approved", decidedByViewer: true, attributionConfirmed: true });
        return Response.json({ error: "Session modifiée",
          ...(scenario === "extra context refusal field" ? { context: "unexpected" } : {}),
        }, { status: 409 });
      }
      if (path === "/console") {
        if (!currentCookie) return anonymousRefusal();
        if (scenario === "transfer during console refusal") transferred = true;
        if (scope === "merchant") return scenario === "empty denial" ? new Response(null, { status: 403 }) : consoleRefusal();
        expect([...target.searchParams]).toEqual([["account", id]]);
        if (scenario === "marker without counts") return Response.json({ api: "QMAPS" });
        if (scenario === "invalid count") return Response.json({ ...consoleStats, media: Number.MAX_SAFE_INTEGER + 1 });
        if (scenario === "wrong database") return Response.json({ ...consoleStats, database: "fixture-other-db" });
        return Response.json(consoleStats);
      }
      if (path === `/console/claims/${claimId}` && currentCookie === cookie && scope === "admin") {
        expect([...target.searchParams]).toEqual([["account", id]]);
        if (scenario === "missing receipt") return Response.json({ error: "Introuvable" }, { status: 404 });
        return Response.json({ id: scenario === "wrong receipt ID" ? id : claimId,
          status: scenario === "rejected receipt" ? "rejected" : "approved",
          decidedByViewer: scenario !== "different reviewer", attributionConfirmed: scenario !== "ownership transferred" && !transferred,
          ...(scenario === "extra private field" ? { contactName: "fixture-private-row" } : {}) });
      }
      if (path === "/console/claims" && currentCookie === cookie && scope === "admin") {
        expect([...target.searchParams]).toEqual([["account", id]]);
        if (scenario === "transfer during queue") transferred = true;
        if (scenario === "missing claim queue") return Response.json({ error: "Introuvable" }, { status: 404 });
        if (scenario === "invalid claim queue") return Response.json([{ id, placeId, createdAt: "wrong",
          placeName: "fixture-private-row", approvalAvailable: "false" }]);
        if (scenario === "approved still pending" || scenario === "invalid review version") {
          return Response.json([{ id: claimId.toUpperCase(), placeId, placeName: "Fiche de recette", approvalAvailable: true,
            createdAt: "2026-12-02T00:00:00.000Z", reviewVersion: scenario === "invalid review version" ? "bad" : "f".repeat(64) }]);
        }
        return Response.json(target.origin === clientOrigins[0] ?
          [{ id, placeId, placeName: "Fiche de recette", createdAt: "2026-12-02T00:00:00.000Z", approvalAvailable: false }] : []);
      }
      if (path === "/me" && currentCookie === cookie && revoked.has(target.origin)) return sessionRefusal();
      if (path === "/me" && currentCookie === cookie)
        return Response.json({ id, handle, roles: scope === "admin" ? ["admin"] : ["user"], claim_history_available: true });
      throw new Error("Unexpected request");
    });

    const claimCheck = ["transfer during console refusal", "approved claim", "pending claim", "former owner", "missing management flag", "extra claim field",
      "ignored claim context", "extra claim refusal field"].includes(scenario);
    const mode = checkAdminReceipt ? "admin-approval" : claimCheck ? "approved-claim" : scope;
    const verification = verifyAuthenticatedRouting(env, request, report, mode);
    const success = ["nominal", "approved claim", "exact approval receipt"].includes(scenario);
    if (success) {
      await verification;
      expect(report).toHaveBeenCalledTimes(3);
      expect(request.mock.calls.filter(([url]) => url.includes("/profile?")).length).toBe(scope === "merchant" ? 6 : 0);
      expect(request.mock.calls.filter(([url]) => url.includes("/console?")).length).toBe(scope === "admin" ? 9 : 0);
      expect(request.mock.calls.filter(([url]) => url.includes(transferPage))).toHaveLength(scope === "admin" ? 9 : 0);
      expect(request.mock.calls.filter(([url]) => url.includes(historyRoute))).toHaveLength(scope === "admin" ? 9 : 0);
      expect(request.mock.calls.filter(([url]) => url.includes("/console/claims?")).length).toBe(scope === "admin" ? 6 : 0);
      expect(request.mock.calls.filter(([url]) => url.includes("/claim?"))).toHaveLength(claimCheck ? 6 : 0);
      expect(request.mock.calls.filter(([url]) => url.includes(ownClaims))).toHaveLength(claimCheck ? 9 : 0);
      expect(request.mock.calls.filter(([url]) => url.includes(`/console/claims/${claimId}?`))).toHaveLength(checkAdminReceipt ? 9 : 0);
      if (checkAdminReceipt) expect(report.mock.calls.flat().join(" ")).toContain("approbation de cet administrateur");
      if (claimCheck) expect(report.mock.calls.flat().join(" ")).toContain("revendication approuvée");
      if (scope === "admin") expect(report.mock.calls.flat().join(" ")).not.toContain("Fiche de recette");
    } else {
      const failure = scenario === "approved still pending" ? /encore en attente/ :
        scenario === "invalid review version" ? /liste inattendue/ : scenario.startsWith("ignored ") && scenario.endsWith(" context") ? /HTTP 200, attendu 409/ :
        (scenario === "extra context refusal field" || scenario === "extra claim refusal field") ? /contexte de compte différent/ : checkAdminReceipt ? (scenario === "missing receipt" ? /console\/claims\/\{id\} — HTTP 404/ : /reçu exact/) : claimCheck ? /revendication approuvée/ : scenario === "missing profile" ? /HTTP 404, attendu 200/ : scenario === "wrong profile ID"
        ? /profil exact/ : scenario === "ignored expected account" ? /HTTP 200, attendu 409/ :
          scenario === "empty denial" ? /Réponse JSON requise/ : scenario === "missing claim queue"
            ? /HTTP 404, attendu 200/ : scenario === "invalid claim queue" ? /liste inattendue \(\/console\/claims\)/ : /console QMAPS inattendue/;
      await expect(verification).rejects.toThrow(failure);
      expect(report).not.toHaveBeenCalled();
    }
    expect(report.mock.calls.flat().join(" ")).not.toContain(claimId);
    expect(request.mock.calls.filter(([url]) => url.endsWith("/accounts/logout"))).toHaveLength(success ? 3 : 1);
    expect(request.mock.calls.every(([url]) => !url.includes("directory-preferences"))).toBe(true);
  });
});
