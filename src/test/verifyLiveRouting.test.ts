import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli, verifyApiRelease, verifyClaimRouting, verifyDirectoryPages, verifyLiveRouting, verifyPublicMedia } from "../../scripts/verify-live-routing.mjs";

function apiResponse(url: string) {
  if (url.endsWith("/health")) return Response.json({ service: "QMAPS", database: "PostgreSQL" });
  if (url.includes("/directory?")) return Response.json({ items: [], next: null });
  return Response.json({ error: "Connexion requise" }, { status: 401, headers: { "Cache-Control": "no-store" } });
}

describe("QMAPS live routing smoke", () => {
  beforeEach(() => {
    vi.stubGlobal("AbortSignal", { timeout: () => new AbortController().signal });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("accepts healthy JSON routes and anonymous 401 responses on all three domains", async () => {
    const request = vi.fn(async (url: string) => apiResponse(url));
    const results = await verifyLiveRouting(request);

    expect(results).toHaveLength(12);
    expect(results.every(result => result.error === null)).toBe(true);
    expect(request.mock.calls.filter(([url]) => url.startsWith("https://qmaps.ca/"))).toHaveLength(4);
    expect(request.mock.calls.filter(([url]) => url.startsWith("https://www.qmaps.ca/"))).toHaveLength(4);
    expect(request.mock.calls.filter(([url]) => url.startsWith("https://qmaps.takatak.ca/"))).toHaveLength(4);
  });

  it("distinguishes HTTP refusals, malformed JSON and missing responses on preferences", async () => {
    const request = vi.fn(async (url: string) => {
      if (!url.endsWith("/me/directory-preferences")) return apiResponse(url);
      const host = new URL(url).hostname;
      if (host === "qmaps.ca") return new Response("private upstream message", { status: 503 });
      if (host === "www.qmaps.ca") return new Response("private malformed reply", {
        status: 401, headers: { "Content-Type": "application/json; charset=utf-8" },
      });
      throw new Error("private transport details");
    });
    const rows = await verifyLiveRouting(request);
    expect(request).toHaveBeenCalledTimes(12);
    expect(rows.filter(row => row.error).map(row => row.error)).toEqual([
      expect.stringContaining("HTTP 503, text/plain"),
      expect.stringContaining("HTTP 401, application/json — JSON invalide"),
      "Aucune réponse HTTP reçue",
    ]);
    expect(JSON.stringify(rows)).not.toContain("private");
  });

  it("rejects a cacheable or expanded 401 as proof of the anonymous preferences refusal", async () => {
    const path = "/api/v1/browser/me/directory-preferences";
    const cached = "https://qmaps.ca" + path;
    const expanded = "https://www.qmaps.ca" + path;
    const request = vi.fn(async (url: string) => {
      if (url === cached) return Response.json({ error: "Connexion requise" }, {
        status: 401, headers: { "Cache-Control": "public, max-age=60" },
      });
      if (url === expanded) return Response.json({ error: "Connexion requise", hint: "local fixture" }, {
        status: 401, headers: { "Cache-Control": "no-store" },
      });
      return apiResponse(url);
    });
    expect((await verifyLiveRouting(request)).filter(row => row.error)).toEqual([
      { url: cached, error: expect.stringContaining("mise en cache") },
      { url: expanded, error: expect.stringContaining("champs supplémentaires") },
    ]);
  });

  describe("opt-in public media proof", () => {
    const place = "b1230000-0000-4000-a000-000000000001";
    const photo = "b1230000-0000-4000-a000-000000000002";
    const mime = "image/png";
    const png = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNoXhMGAAM7AYaBFNgoAAAAAElFTkSuQmCC", "base64"));
    const otherPng = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMgkDAAD4AJ3MaiF4AAAAAElFTkSuQmCC", "base64"));
    const ownerGallery = () => Response.json({ photos: [{ id: photo }], next: null });
    const hostedPng = (bytes = png) => new Response(bytes, { headers: { "content-type": mime } });

    it("checks only the associated public asset on both domains and redacts image identifiers and hashes", async () => {
      const request = vi.fn(async (url: string, options: RequestInit) => {
        expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
        const headers = new Headers(options.headers);
        expect(headers.has("Authorization")).toBe(false);
        expect(headers.has("Cookie")).toBe(false);
        if (url.endsWith(`/places/${place}/photos`)) {
          expect(headers.get("Accept")).toBe("application/json");
          return ownerGallery();
        }
        expect(url).toMatch(new RegExp(`/photos/${photo}$`));
        expect(headers.get("Accept")).toBe("image/png, image/jpeg");
        return hostedPng();
      });
      const results = await verifyPublicMedia(place, photo, request);
      expect(request).toHaveBeenCalledTimes(4);
      expect(results).toEqual(["https://qmaps.ca", "https://www.qmaps.ca"].map(origin => ({
        url: origin + "/api/v1/browser/photos/[référence-publique]", error: null,
      })));
      expect(JSON.stringify(results)).not.toContain(photo);
    });

    it.each(["unrelated", "missing", "html", "wrong bytes", "offline", "redirect", "oversized"] as const)(
      "fails instead of attesting to a broken gallery or photo (%s)", async kind => {
        const cancelled = vi.fn();
        const request = vi.fn(async (address: string) => {
          const url = new URL(address);
          const bad = url.hostname === "www.qmaps.ca";
          if (url.pathname.endsWith(`/places/${place}/photos`))
            return bad && kind === "unrelated" ? Response.json({ photos: [{ id: place }], next: null }) : ownerGallery();
          if (!bad) return hostedPng();
          if (kind === "missing") return Response.json({ error: "Introuvable" }, { status: 404 });
          if (kind === "html") return new Response("<html>QMAPS</html>", { headers: { "content-type": "text/html" } });
          if (kind === "wrong bytes") return new Response("not an image", { headers: { "content-type": mime } });
          if (kind === "offline") throw new Error("Sensitive transport details must not be logged");
          if (kind === "redirect") return Response.redirect("https://qmaps.ca/not-a-photo");
          if (kind === "oversized") return new Response(new ReadableStream({
            start: stream => stream.enqueue(new Uint8Array(3 * 1024 * 1024 + 1)), cancel: cancelled,
          }), { headers: { "content-type": mime } });
          throw new Error("Photo must not be fetched without association");
        });
        const results = await verifyPublicMedia(place, photo, request);
        expect(results[0].error).toBeNull();
        const expected = { unrelated: "première page", missing: "404", html: "text/html", "wrong bytes": "format annoncé",
          offline: "lecture de la photo a échoué", redirect: "302", oversized: "3 Mio" }[kind];
        expect(results[1].error).toContain(expected);
        expect(JSON.stringify(results)).not.toMatch(/Sensitive transport details|not an image|not-a-photo/);
        expect(request).toHaveBeenCalledTimes(kind === "unrelated" ? 3 : 4);
        if (kind === "oversized") expect(cancelled).toHaveBeenCalledOnce();
      },
    );

    it("does not treat two different valid binary responses as proof of one photo", async () => {
      const request = vi.fn(async (url: string) => url.endsWith(`/photos/${photo}`)
        ? hostedPng(url.startsWith("https://www.") ? otherPng : png) : ownerGallery());
      const results = await verifyPublicMedia(place, photo, request);
      expect(results.map(result => result.error)).toEqual(Array(2).fill("Les deux domaines servent des photos différentes"));
      expect(results.every(result => Object.keys(result).length === 2)).toBe(true);
    });

    it("rejects malformed media input before making a request", async () => {
      const request = vi.fn();
      await expect(verifyPublicMedia(place, "https://qmaps.ca/photos/something", request)).rejects.toThrow("Deux UUID");
      await expect(verifyPublicMedia(place, photo + "\n", request)).rejects.toThrow("Deux UUID");
      expect(request).not.toHaveBeenCalled();
    });
  });

  it("reports a successful SPA fallback and a redirect without following either", async () => {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.redirect).toBe("manual");
      if (url === "https://www.qmaps.ca/api/v1/health") {
        return new Response("<html>QMAPS</html>", { headers: { "content-type": "text/html" } });
      }
      if (url === "https://qmaps.ca/api/v1/browser/me/directory-preferences") {
        return Response.redirect("https://api.qmaps.ca/v1/browser/me/directory-preferences");
      }
      return apiResponse(url);
    });
    const failures = (await verifyLiveRouting(request)).filter(result => result.error);

    expect(failures).toHaveLength(2);
    expect(failures).toEqual(expect.arrayContaining([
      { url: "https://www.qmaps.ca/api/v1/health", error: expect.stringContaining("200, text/html") },
      { url: "https://qmaps.ca/api/v1/browser/me/directory-preferences", error: expect.stringContaining("302") },
    ]));
  });

  it("keeps checking the other routes when a response is unreachable or malformed", async () => {
    const request = async (url: string) => {
      if (url === "https://www.qmaps.ca/api/v1/health") throw new Error("indisponible");
      if (url === "https://qmaps.ca/api/v1/browser/directory?limit=1") return Response.json({ items: [] });
      return apiResponse(url);
    };

    const results = await verifyLiveRouting(request);
    expect(results).toHaveLength(12);
    expect(results.filter(result => result.error)).toHaveLength(2);
  });

  describe.each([
    ["--subscription-route", "billing/subscription"],
    ["--owner-reviews", "owner-reviews"],
  ])("%s on the direct API and browser aliases", (flag, suffix) => {
    const place = "b1230000-0000-4000-a000-000000000001";
    const sha = "1234567890abcdef1234567890abcdef12345678";
    const args = ["--api-sha", sha, flag, place];
    const path = `/places/${place}/${suffix}`;
    const urls = ["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"]
      .map(origin => origin + "/api/v1/browser" + path).concat("https://api.qmaps.ca/v1" + path);
    const denied = (cache = "private, no-store", error = "Connexion requise") =>
      Response.json({ error }, { status: 401, headers: { "Cache-Control": cache } });
    it.each(["ready", "old direct API", "cached refusal", "missing private", "unrelated JSON", "wrong 401 shape"])("checks all origins between matching release manifests (%s)", async scenario => {
      const request = vi.fn(async (url: string, options: RequestInit) => {
        if (url.endsWith("/release")) return Response.json({ service: "QMAPS", component: "api", sha }, { headers: { "Cache-Control": "no-store" } });
        if (!url.endsWith(path)) return apiResponse(url);
        expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
        const headers = new Headers(options.headers);
        expect(headers.has("authorization") || headers.has("cookie")).toBe(false);
        if (url === urls[3]) {
          if (scenario === "old direct API") return Response.json({ error: "Introuvable" }, { status: 404 });
          if (scenario === "cached refusal") return denied("public, max-age=60");
          if (scenario === "missing private") return denied("no-store");
          if (scenario === "unrelated JSON") return denied("private, no-store", "Autre service");
          if (scenario === "wrong 401 shape") return Response.json({ error: "Connexion requise", subscription: {} }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
        }
        return denied();
      });
      const results = await runCli(args, request);
      expect(results.filter(row => row.url.endsWith(path)).map(row => row.url)).toEqual(urls);
      expect(results.filter(row => row.error).map(row => row.url)).toEqual(scenario === "ready" ? [] : [urls[3]]);
      const calls = request.mock.calls.map(([url]) => url);
      expect(calls.slice(0, 4).every(url => url.endsWith("/release"))).toBe(true);
      expect(calls.slice(-4)).toEqual(calls.slice(0, 4));
    });

    it("validates the release and listing before reading any route", async () => {
      const request = vi.fn();
      await expect(runCli([...args, flag, place], request)).rejects.toThrow("Usage");
      await expect(runCli([flag, place], request)).rejects.toThrow("--api-sha");
      await expect(runCli(["--api-sha", sha, flag, "not-a-uuid"], request)).rejects.toThrow("UUID");
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe("owner editor route proof", () => {
    const place = "b1230000-0000-4000-a000-000000000001";
    const sha = "1234567890abcdef1234567890abcdef12345678";
    const sections = ["profile", "contact", "address", "categories", "hours", "special-hours", "history", "amenities", "attributes"];
    const bases = ["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"]
      .map(origin => origin + "/api/v1/browser").concat("https://api.qmaps.ca/v1");

    it.each(["ready", "older API", "malformed denial", "cached denial", "SPA fallback"])(
      "requires each of the nine exact GETs on every origin (%s)", async scenario => {
        const request = vi.fn(async (url: string, options: RequestInit) => {
          if (url.endsWith("/release")) return Response.json({ service: "QMAPS", component: "api", sha },
            { headers: { "Cache-Control": "no-store" } });
          if (!url.includes("/places/")) return apiResponse(url);
          expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
          const headers = new Headers(options.headers);
          expect(headers.has("authorization") || headers.has("cookie")).toBe(false);
          const isTestFailure = url === bases[3] + "/places/" + place + "/special-hours";
          if (isTestFailure && scenario === "older API") return Response.json({ error: "Introuvable" }, { status: 404 });
          if (isTestFailure && scenario === "SPA fallback") return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
          const body = isTestFailure && scenario === "malformed denial"
            ? { error: "Connexion requise", data: {} } : { error: "Connexion requise" };
          return Response.json(body, { status: 401, headers: {
            "Cache-Control": isTestFailure && scenario === "cached denial" ? "public, no-store" : "no-store",
          } });
        });
        const result = await runCli(["--api-sha", sha, "--owner-editor-routes", place], request);
        const calls = request.mock.calls.map(([url]) => url);
        expect(calls.filter(url => url.includes("/places/"))).toEqual(bases.flatMap(base =>
          sections.map(section => base + "/places/" + place + "/" + section)));
        expect(calls.slice(0, 4).every(url => url.endsWith("/release"))).toBe(true);
        expect(calls.slice(-4)).toEqual(calls.slice(0, 4));
        expect(result.filter(row => row.error).map(row => row.url)).toEqual(scenario === "ready" ? [] :
          [bases[3] + "/places/[fiche-publique]/special-hours"]);
        expect(JSON.stringify(result)).not.toContain(place);
      },
    );

    it("requires an exact API SHA and a single complete UUID before any request", async () => {
      const request = vi.fn();
      await expect(runCli(["--owner-editor-routes", place], request)).rejects.toThrow("exige --api-sha");
      await expect(runCli(["--api-sha", sha, "--owner-editor-routes", place + "\n"], request)).rejects.toThrow("UUID");
      await expect(runCli(["--api-sha", sha, "--owner-editor-routes", place, "--owner-editor-routes", place], request)).rejects.toThrow("Usage");
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe("opt-in claim routes on public domains and the direct API", () => {
    const place = "b1230000-0000-4000-a000-000000000001";

    it("checks four protected routes on every QMAPS origin without a session or mutation", async () => {
      const request = vi.fn(async (url: string, options: RequestInit) => {
        expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
        expect(new Headers(options.headers).has("Authorization")).toBe(false);
        expect(new Headers(options.headers).has("Cookie")).toBe(false);
        return apiResponse(url);
      });
      const expected = ["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"].flatMap(origin => [
        `${origin}/api/v1/browser/places/${place}/claim`,
        `${origin}/api/v1/browser/places/${place}/profile`,
        `${origin}/api/v1/browser/console/claims`,
        `${origin}/api/v1/browser/me/claims`,
      ]).concat([
        `https://api.qmaps.ca/v1/places/${place}/claim`,
        `https://api.qmaps.ca/v1/places/${place}/profile`,
        "https://api.qmaps.ca/v1/console/claims",
        "https://api.qmaps.ca/v1/me/claims",
      ]);
      expect(await verifyClaimRouting(place, request)).toEqual(expected.map(url => ({ url, error: null })));
      expect(request).toHaveBeenCalledTimes(16);
    });

    it("rejects a claim refusal with cache permission even when its status and message match", async () => {
      const cached = `https://api.qmaps.ca/v1/places/${place}/claim`;
      const request = vi.fn(async (url: string) => url === cached
        ? Response.json({ error: "Connexion requise" }, { status: 401, headers: { "Cache-Control": "public, no-store" } })
        : apiResponse(url));
      expect((await verifyClaimRouting(place, request)).filter(row => row.error)).toEqual([
        { url: cached, error: expect.stringContaining("mise en cache") },
      ]);
    });

    it("reports missing routes instead of treating them as successful guest protection", async () => {
      const request = vi.fn(async (url: string) => url.endsWith("/console/claims")
        ? Response.json({ error: "Introuvable" }, { status: 404 }) : apiResponse(url));
      const results = await verifyClaimRouting(place, request);
      expect(results.filter(row => row.error).map(row => row.error))
        .toEqual(Array(4).fill(expect.stringContaining("HTTP 404")));
      expect(request).toHaveBeenCalledTimes(16);
    });

    it("fails closed if the claimant's own history is missing behind one domain despite a matching release", async () => {
      const sha = "1234567890abcdef1234567890abcdef12345678";
      const missing = "https://www.qmaps.ca/api/v1/browser/me/claims";
      const request = vi.fn(async (url: string) => url.endsWith("/release")
        ? Response.json({ service: "QMAPS", component: "api", sha }, { headers: { "Cache-Control": "no-store" } })
        : url === missing ? Response.json({ error: "Introuvable" }, { status: 404 }) : apiResponse(url));
      expect((await verifyApiRelease(sha, request)).every(result => !result.error)).toBe(true);
      expect((await verifyClaimRouting(place, request)).filter(result => result.error)).toEqual([
        { url: missing, error: expect.stringContaining("HTTP 404") },
      ]);
    });

    it("fails when the direct API still serves an old image without claim/manage routes", async () => {
      const request = vi.fn(async (url: string) => url.startsWith("https://api.qmaps.ca/v1/")
        ? Response.json({ error: "Introuvable" }, { status: 404 })
        : apiResponse(url));
      const results = await verifyClaimRouting(place, request);
      expect(results).toHaveLength(16);
      expect(results.filter(row => row.error).map(row => row.url)).toEqual([
        `https://api.qmaps.ca/v1/places/${place}/claim`,
        `https://api.qmaps.ca/v1/places/${place}/profile`,
        "https://api.qmaps.ca/v1/console/claims",
        "https://api.qmaps.ca/v1/me/claims",
      ]);
      expect(results.slice(0, 12).every(row => row.error === null)).toBe(true);
    });

    it("requires the exact claim receipt route on every origin when validating a newer API release", async () => {
      const sha = "1234567890abcdef1234567890abcdef12345678";
      const receipt = `/places/${place}/claim/receipt`;
      const missing = `https://www.qmaps.ca/api/v1/browser${receipt}`;
      const cacheable = `https://api.qmaps.ca/v1${receipt}`;
      const request = vi.fn(async (url: string, options: RequestInit) => {
        expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
        expect(new Headers(options.headers).has("Cookie")).toBe(false);
        expect(new Headers(options.headers).has("Authorization")).toBe(false);
        if (url.endsWith("/release")) return Response.json({ service: "QMAPS", component: "api", sha }, {
          headers: { "Cache-Control": "no-store" },
        });
        if (url === missing) return Response.json({ error: "Introuvable" }, { status: 404 });
        if (url === cacheable) return apiResponse(url);
        if (url.endsWith(receipt)) return Response.json({ error: "Connexion requise" }, {
          status: 401, headers: { "Cache-Control": "private, no-store" },
        });
        return apiResponse(url);
      });
      const legacy = await runCli(["--api-sha", sha, "--claim-routes", place], request);
      expect(legacy.every(row => row.error === null)).toBe(true);
      expect(request.mock.calls.some(([url]) => url.endsWith(receipt))).toBe(false);
      request.mockClear();

      const candidate = await runCli(["--api-sha", sha, "--claim-routes", place, "--claim-receipt-route", place], request);
      expect(candidate.filter(row => row.error)).toEqual([
        { url: missing, error: expect.stringContaining("HTTP 404") },
        { url: cacheable, error: expect.stringContaining("privé") },
      ]);
      const urls = request.mock.calls.map(([url]) => url);
      expect(urls.filter(url => url.endsWith(receipt))).toHaveLength(4);
      expect(urls.slice(0, 4).every(url => url.endsWith("/release"))).toBe(true);
      expect(urls.slice(-4).every(url => url.endsWith("/release"))).toBe(true);
    });

    it("validates the receipt route arguments before making any request", async () => {
      const sha = "1234567890abcdef1234567890abcdef12345678";
      const request = vi.fn();
      await expect(runCli(["--claim-receipt-route", place], request)).rejects.toThrow("exige --api-sha");
      await expect(runCli(["--api-sha", sha, "--claim-receipt-route", "restaurant"], request)).rejects.toThrow("UUID");
      expect(request).not.toHaveBeenCalled();
    });

    it("checks the withdrawal receipt on all origins inside the exact API release verification", async () => {
      const sha = "1234567890abcdef1234567890abcdef12345678";
      const withdrawal = `/places/${place}/claim/withdrawals/00000000-0000-4000-8000-000000000000`;
      const missing = `https://www.qmaps.ca/api/v1/browser${withdrawal}`;
      const cacheable = `https://api.qmaps.ca/v1${withdrawal}`;
      const request = vi.fn(async (url: string, options: RequestInit) => {
        expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
        expect(options.body).toBeUndefined();
        expect(new Headers(options.headers).has("Cookie")).toBe(false);
        expect(new Headers(options.headers).has("Authorization")).toBe(false);
        if (url.endsWith("/release")) return Response.json({ service: "QMAPS", component: "api", sha }, {
          headers: { "Cache-Control": "no-store" },
        });
        if (url === missing) return Response.json({ error: "Introuvable" }, { status: 404 });
        if (url === cacheable) return apiResponse(url);
        if (url.endsWith(withdrawal) || url.endsWith("/claim/receipt"))
          return Response.json({ error: "Connexion requise" }, {
            status: 401, headers: { "Cache-Control": "private, no-store" },
          });
        return apiResponse(url);
      });
      const submission = await runCli(["--api-sha", sha, "--claim-receipt-route", place], request);
      expect(submission.every(row => row.error === null)).toBe(true);
      expect(request.mock.calls.some(([url]) => url.endsWith(withdrawal))).toBe(false);
      request.mockClear();

      const candidate = await runCli(["--api-sha", sha, "--claim-withdrawal-route", place], request);
      expect(candidate.filter(row => row.error)).toEqual([
        { url: missing, error: expect.stringContaining("HTTP 404") },
        { url: cacheable, error: expect.stringContaining("privé") },
      ]);
      const urls = request.mock.calls.map(([url]) => url);
      expect(urls.filter(url => url.endsWith(withdrawal))).toEqual([
        `https://qmaps.ca/api/v1/browser${withdrawal}`,
        missing,
        `https://qmaps.takatak.ca/api/v1/browser${withdrawal}`,
        cacheable,
      ]);
      expect(urls.slice(0, 4).every(url => url.endsWith("/release"))).toBe(true);
      expect(urls.slice(-4).every(url => url.endsWith("/release"))).toBe(true);
    });

    it("validates the withdrawal receipt arguments before making any request", async () => {
      const sha = "1234567890abcdef1234567890abcdef12345678";
      const request = vi.fn();
      await expect(runCli(["--claim-withdrawal-route", place], request)).rejects.toThrow("exige --api-sha");
      await expect(runCli(["--api-sha", sha, "--claim-withdrawal-route", "restaurant"], request)).rejects.toThrow("UUID");
      await expect(runCli(["--api-sha", sha, "--claim-withdrawal-route", place, "--claim-withdrawal-route", place], request))
        .rejects.toThrow("Usage");
      expect(request).not.toHaveBeenCalled();
    });

    it("rejects an invalid listing identifier before sending any request", async () => {
      const request = vi.fn();
      await expect(verifyClaimRouting("restaurant", request)).rejects.toThrow("UUID");
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe("ownership console publication proof", () => {
    const sha = "1234567890abcdef1234567890abcdef12345678";
    const fixture = "00000000-0000-4000-8000-000000000000";
    const photoPage = `/console/photo-reports/page?account=${fixture}`;
    const listingReceipt = `/console/listing-reports/${fixture}/receipt?account=${fixture}`;
    const paths = [
      `/console/claims/${fixture}`, "/console/claim-decisions", "/console/owner-transfers",
      "/console/owner-transfers/page", `/console/owner-transfers/requests/${fixture}`,
      `/console/owner-transfers/${fixture}`, photoPage, listingReceipt,
    ];
    const bases = ["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"]
      .map(origin => origin + "/api/v1/browser").concat("https://api.qmaps.ca/v1");
    const expected = bases.flatMap(base => paths.map(path => base + path));

    it.each(["ready", "missing queue", "missing photo page", "missing listing receipt",
      "shared listing receipt cache", "shared receipt cache", "changed API"])(
      "requires protected ownership routes and the same API release (%s)", async scenario => {
        let manifests = 0;
        const request = vi.fn(async (url: string, options: RequestInit) => {
          expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
          const headers = new Headers(options.headers);
          expect(headers.has("Authorization") || headers.has("Cookie")).toBe(false);
          if (url.endsWith("/release")) {
            const observed = ++manifests > 4 && scenario === "changed API" ? "a".repeat(40) : sha;
            return Response.json({ service: "QMAPS", component: "api", sha: observed }, {
              headers: { "Cache-Control": "no-store" },
            });
          }
          if (!expected.includes(url)) return apiResponse(url);
          if (scenario === "missing queue" && url === bases[0] + paths[3])
            return Response.json({ error: "Introuvable" }, { status: 404 });
          if (scenario === "missing photo page" && url === bases[1] + photoPage)
            return Response.json({ error: "Introuvable" }, { status: 404 });
          if (scenario === "missing listing receipt" && url === bases[1] + listingReceipt)
            return Response.json({ error: "Introuvable" }, { status: 404 });
          const shared = (scenario === "shared receipt cache" && url === bases[3] + paths[4]) ||
            (scenario === "shared listing receipt cache" && url === bases[3] + listingReceipt);
          const cache = shared ? "no-store" : "private, no-store";
          return Response.json({ error: "Connexion requise" }, { status: 401, headers: { "Cache-Control": cache } });
        });

        const results = await runCli(["--api-sha", sha, "--ownership-console"], request);
        expect(results.filter(row => expected.includes(row.url)).map(row => row.url)).toEqual(expected);
        const calls = request.mock.calls.map(([url]) => url);
        expect(calls.slice(0, 4).every(url => url.endsWith("/release"))).toBe(true);
        expect(calls.slice(-4)).toEqual(calls.slice(0, 4));
        const errors = results.filter(row => row.error);
        if (scenario === "missing queue") expect(errors).toEqual([{ url: bases[0] + paths[3], error: expect.stringContaining("HTTP 404") }]);
        else if (scenario === "missing photo page")
          expect(errors).toEqual([{ url: bases[1] + photoPage, error: expect.stringContaining("HTTP 404") }]);
        else if (scenario === "missing listing receipt")
          expect(errors).toEqual([{ url: bases[1] + listingReceipt, error: expect.stringContaining("HTTP 404") }]);
        else if (scenario === "shared listing receipt cache")
          expect(errors).toEqual([{ url: bases[3] + listingReceipt, error: expect.stringContaining("privé") }]);
        else if (scenario === "shared receipt cache") expect(errors).toEqual([{ url: bases[3] + paths[4], error: expect.stringContaining("privé") }]);
        else if (scenario === "changed API") {
          expect(errors).toHaveLength(4);
          expect(errors.every(row => row.phase === "après les contrôles" && row.error?.includes("SHA API reçu"))).toBe(true);
        } else expect(errors).toEqual([]);
      },
    );

    it("requires an exact API SHA and rejects duplicate scopes before any request", async () => {
      const request = vi.fn();
      await expect(runCli(["--ownership-console"], request)).rejects.toThrow("exige --api-sha");
      await expect(runCli(["--api-sha", "court", "--ownership-console"], request)).rejects.toThrow("40 caractères");
      await expect(runCli(["--api-sha", sha, "--ownership-console", "--ownership-console"], request)).rejects.toThrow("Usage");
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe("stable release evidence across combined HTTP checks", () => {
    const sha = "1234567890abcdef1234567890abcdef12345678";
    const other = "a".repeat(40);
    const place = "b1230000-0000-4000-a000-000000000001";
    const manifest = (value: string) => Response.json({ service: "QMAPS", component: "api", sha: value },
      { headers: { "Cache-Control": "no-store" } });

    it("rejects a rollout which changes the exact SHA while protected routes are checked", async () => {
      let observedProtectedRoute = false;
      const request = vi.fn(async (url: string) => {
        if (url.endsWith("/release")) {
          return manifest(observedProtectedRoute && new URL(url).hostname === "www.qmaps.ca" ? other : sha);
        }
        if (url.endsWith("/me/claims")) observedProtectedRoute = true;
        return apiResponse(url);
      });
      const results = await runCli(["--api-sha", sha, "--claim-routes", place], request);
      expect(results.filter(result => result.error)).toEqual([{
        url: "https://www.qmaps.ca/api/v1/release", phase: "après les contrôles",
        error: expect.stringContaining(`SHA API reçu ${other}`),
      }]);
    });

    it("reads the expected API revision on all four origins before and after, without changing anonymous checks", async () => {
      const request = vi.fn(async (url: string) => url.endsWith("/release") ? manifest(sha) : apiResponse(url));
      const results = await runCli(["--api-sha", sha, "--claim-routes", place], request);
      const paths = request.mock.calls.map(([url]) => url);
      expect(paths.slice(0, 4).every(path => path.endsWith("/release"))).toBe(true);
      expect(paths.slice(4, -4).every(path => !path.endsWith("/release"))).toBe(true);
      expect(paths.slice(-4)).toEqual(paths.slice(0, 4));
      expect(paths).toHaveLength(37);
      expect(results.filter(result => result.error)).toEqual([]);
      expect(results.filter(result => result.phase === "avant les contrôles")).toHaveLength(4);
      expect(results.filter(result => result.phase === "après les contrôles")).toHaveLength(4);
    });

    it("does not certify a matching image when the direct API has not reached PostgreSQL readiness", async () => {
      const direct = "https://api.qmaps.ca/v1/health";
      const request = vi.fn(async (url: string, options: RequestInit) => {
        if (url.endsWith("/release")) return manifest(sha);
        if (url !== direct) return apiResponse(url);
        expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual" });
        expect(new Headers(options.headers).has("Authorization")).toBe(false);
        return Response.json({ error: "Service temporairement indisponible" }, { status: 503 });
      });
      const results = await runCli(["--api-sha", sha], request);
      expect(results.filter(result => result.error)).toEqual([
        { url: direct, error: expect.stringContaining("HTTP 503") },
      ]);
      const requests = request.mock.calls.map(([url]) => url);
      expect(requests.filter(url => url === direct)).toHaveLength(1);
      expect(requests.indexOf(direct)).toBeGreaterThanOrEqual(4);
      expect(requests.indexOf(direct)).toBeLessThan(requests.length - 4);
    });

    it("does not read a release manifest when no exact API SHA was requested", async () => {
      const request = vi.fn(async (url: string) => apiResponse(url));
      const results = await runCli([], request);
      expect(results).toHaveLength(12);
      expect(results.filter(result => result.error)).toEqual([]);
      expect(request.mock.calls.every(([url]) => !url.endsWith("/release"))).toBe(true);
    });
  });

  describe("opt-in API revision proof", () => {
    const sha = "1234567890abcdef1234567890abcdef12345678";
    const release = { service: "QMAPS", component: "api", sha };

    it("checks the API independently of the web manifest on all four origins", async () => {
      const request = vi.fn(async (url: string, options: RequestInit) => {
        expect(new Headers(options.headers).has("Authorization")).toBe(false);
        expect(options.redirect).toBe("manual");
        expect(url).toMatch(/\/v1\/release$/);
        return Response.json(release, { headers: { "Cache-Control": "private, no-store" } });
      });
      const result = await verifyApiRelease(sha, request);
      expect(request).toHaveBeenCalledTimes(4);
      expect(result).toEqual([
        { url: "https://qmaps.ca/api/v1/release", error: null },
        { url: "https://www.qmaps.ca/api/v1/release", error: null },
        { url: "https://qmaps.takatak.ca/api/v1/release", error: null },
        { url: "https://api.qmaps.ca/v1/release", error: null },
      ]);
    });

    it("detects an old or unstamped API and rejects a web manifest or HTML", async () => {
      const stale = "a".repeat(40);
      const request = vi.fn(async (url: string) => {
        const host = new URL(url).hostname;
        if (host === "qmaps.ca") return Response.json({ ...release, sha: stale }, {
          headers: { "Cache-Control": "no-store" },
        });
        if (host === "www.qmaps.ca") return Response.json({ ...release, sha: null }, { status: 503 });
        if (host === "qmaps.takatak.ca") return Response.json({ sha });
        return new Response("<html>QMAPS</html>", { headers: { "content-type": "text/html" } });
      });
      const result = await verifyApiRelease(sha, request);
      expect(result.map(check => check.error)).toEqual([
        expect.stringContaining(stale),
        expect.stringContaining("503"),
        expect.stringContaining("image API"),
        expect.stringContaining("text/html"),
      ]);
    });

    it("preserves the API manifest status on both decoding and stream failures", async () => {
      const request = vi.fn(async (url: string) => {
        const host = new URL(url).hostname;
        const headers = { "Content-Type": "application/json" };
        if (host === "qmaps.ca") return new Response("private malformed manifest", { headers });
        if (host === "www.qmaps.ca") return new Response(new ReadableStream({
          start(stream) { stream.error(new Error("private stream failure")); },
        }), { headers });
        return Response.json(release, { headers: { "Cache-Control": "no-store" } });
      });
      const rows = await verifyApiRelease(sha, request);
      expect(request).toHaveBeenCalledTimes(4);
      expect(rows.map(row => row.error)).toEqual([
        "HTTP 200, application/json — JSON invalide",
        "HTTP 200, application/json — Lecture du JSON impossible",
        null, null,
      ]);
      expect(JSON.stringify(rows)).not.toContain("private");
    });

    it("requires a complete known SHA before contacting the API", async () => {
      const request = vi.fn();
      await expect(verifyApiRelease("54d5eaf", request)).rejects.toThrow("40 caractères");
      expect(request).not.toHaveBeenCalled();
    });

    it("does not accept a cacheable API manifest even with the expected SHA", async () => {
      const request = async () => Response.json(release, { headers: { "Cache-Control": "public, max-age=60" } });
      expect((await verifyApiRelease(sha, request)).every(check => check.error?.includes("mise en cache"))).toBe(true);
    });
  });

  describe("opt-in directory pagination", () => {
    const firstCursor = "continuation_1";
    const firstRows = Array.from({ length: 12 }, (_, index) => ({
      id: `b1230000-0000-4000-a000-${String(index + 1).padStart(12, "0")}`,
      city: "Montréal",
    }));
    const lastRow = { id: "b1230000-0000-4000-a000-000000000013", city: "Montréal" };
    const first = () => Response.json({ items: firstRows, next: firstCursor });
    const second = () => Response.json({ items: [lastRow], next: null });
    const continuation = (url: string) => new URL(url).searchParams.has("after");

    it("checks both web and native clients without following redirects or changing filters", async () => {
      const request = vi.fn(async (url: string, options: RequestInit) => {
        const target = new URL(url);
        expect(options.redirect).toBe("manual");
        expect(new Headers(options.headers).has("Authorization")).toBe(false);
        expect(target.searchParams.get("city")).toBe("Montréal");
        expect(target.searchParams.get("sort")).toBe("recommended");
        expect(target.searchParams.get("limit")).toBe("12");
        if (!continuation(url)) return first();
        expect(target.searchParams.get("after")).toBe(firstCursor);
        return second();
      });
      const results = await verifyDirectoryPages(request);

      expect(request).toHaveBeenCalledTimes(14);
      expect(results).toHaveLength(7);
      expect(results.every(result => result.error === null)).toBe(true);
      expect(results.map(result => new URL(result.url).pathname)).toEqual([
        "/api/v1/browser/directory/results", "/api/v1/directory/results",
        "/api/v1/browser/directory/results", "/api/v1/directory/results",
        "/api/v1/browser/directory/results", "/api/v1/directory/results",
        "/v1/directory/results",
      ]);
    });

    it("does not mistake legacy results, HTML or an absent cursor for readiness", async () => {
      const request = vi.fn(async (url: string) => {
        if (url.startsWith("https://api.qmaps.ca/")) return Response.json({ error: "Introuvable" }, { status: 404 });
        if (url.startsWith("https://qmaps.ca/api/v1/directory/")) return new Response("<html>Catalogue</html>", {
          headers: { "content-type": "text/html" },
        });
        if (url.startsWith("https://www.qmaps.ca/api/v1/browser/")) {
          return Response.json({ items: firstRows, next: null });
        }
        return continuation(url) ? second() : first();
      });
      const results = await verifyDirectoryPages(request);
      expect(request).toHaveBeenCalledTimes(11);
      expect(results[6].error).toMatch(/Première page.*404/u);
      expect(results[1].error).toContain("text/html");
      expect(results[2].error).toContain("deuxième page");
      expect(results.filter(result => result.error !== null)).toHaveLength(3);
    });

    it("fails the gate on overlap, a changed city or a non-progressing cursor", async () => {
      const request = async (url: string) => {
        if (!continuation(url)) return first();
        if (url.startsWith("https://qmaps.ca/api/v1/browser/"))
          return Response.json({ items: [firstRows[0]], next: null });
        if (url.startsWith("https://qmaps.ca/api/v1/directory/"))
          return Response.json({ items: [{ ...lastRow, city: "Laval" }], next: null });
        if (url.startsWith("https://api.qmaps.ca/"))
          return Response.json({ items: [lastRow], next: firstCursor });
        return second();
      };
      const results = await verifyDirectoryPages(request);
      expect(results[0].error).toContain("Identifiants répétés");
      expect(results[1].error).toContain("hors de Montréal");
      expect(results[6].error).toContain("curseur sans progression");
      expect(results.filter(result => result.error !== null)).toHaveLength(3);
    });
  });
});
