import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../../scripts/verify-live-routing.mjs";

const sites = ["https://qmaps.ca", "https://www.qmaps.ca"];
const sha = "4157b634b1b582ba4cd935eb44765b235a2bb5c3";
const prior = "82c3afaadbbf23615210ed558be284161a7c6234";
const manifest = "/qmaps-release.json";
const entry = "/assets/index-DqEWR2Ix.js";
const owned = "/assets/OwnedWorkspace-Bcmpl-NO.js";
const admin = "/assets/AdminBusinesses-YCm5a.js";
const assets = [owned, "/assets/RecentDirectory-Fq9W7.js", "/assets/MerchantDashboard-bv6Ps.js", "/assets/MerchantGuestManager-pLG1p.js", admin];
const pages = ["/", "/compte", "/historique", "/merchant", "/merchant/guest-manager", "/admin/businesses"];
const html = `<!doctype html><script src='${entry}' crossorigin type='module'></script>`;
const js = `export const load = [${assets.map(asset => `() => import("./${asset.slice(8)}")`).join(",")}];`;

function response(body: string, type: string, status = 200) {
  return new Response(body, { status, headers: { "Content-Type": type } });
}

function serve(
  override?: (origin: string, path: string, count: number) => Response | undefined,
) {
  const counts = new Map<string, number>();
  return vi.fn(async (raw: string, options: RequestInit) => {
    const { origin, pathname } = new URL(raw);
    expect(sites).toContain(origin);
    expect(options.method).toBe("GET");
    expect(options.credentials).toBe("omit");
    expect(options.redirect).toBe("manual");
    const count = (counts.get(raw) ?? 0) + 1;
    counts.set(raw, count);
    const changed = override?.(origin, pathname, count);
    if (changed) return changed;
    if (pathname === manifest) return Response.json({ sha });
    if (pages.includes(pathname)) return response(html, "text/html; charset=UTF-8");
    if (pathname === entry) return response(js, "application/javascript");
    if (assets.includes(pathname)) return response("export default function Workspace() {}", "text/javascript");
    throw new Error("Requête de recette inattendue");
  });
}

const isApi = (url: string) => url.includes("/api/") || url.startsWith("https://api.qmaps.ca/");

async function apiResponse(raw: string) {
  if (raw.endsWith("/release")) return Response.json(
    { service: "QMAPS", component: "api", sha: prior }, { headers: { "Cache-Control": "no-store" } },
  );
  if (raw.endsWith("/health")) return Response.json({ service: "QMAPS", database: "PostgreSQL" });
  if (raw.includes("/directory?")) return Response.json({ items: [], next: null });
  return Response.json({ error: "Connexion requise" }, { status: 401, headers: { "Cache-Control": "no-store" } });
}

const check = (request: ReturnType<typeof serve>) => runCli(["--web-sha", sha], request);

describe("public Web revision receipt", () => {
  beforeEach(() => vi.stubGlobal("AbortSignal", { timeout: () => new AbortController().signal }));
  afterEach(() => vi.unstubAllGlobals());

  it("only checks the two public sites, with both manifests surrounding the HTML and JS", async () => {
    const request = serve();
    expect((await check(request)).every(result => result.error === null)).toBe(true);
    const urls = request.mock.calls.map(([url]) => url);
    expect(urls.slice(0, 2)).toEqual(sites.map(site => site + manifest));
    expect(urls.slice(-2)).toEqual(sites.map(site => site + manifest));
    for (const site of sites) {
      expect(urls.filter(url => url.startsWith(site))).toEqual([
        site + manifest, ...pages.map(page => site + page), site + entry, ...assets.map(asset => site + asset), site + manifest,
      ]);
    }
  });

  it("keeps the Web manifest HTTP evidence even if cancelling a 503 body fails", async () => {
    const cancel = vi.fn(() => { throw new Error("private cancellation details"); });
    const request = serve(origin => origin === sites[0]
      ? new Response(new ReadableStream({ cancel }), {
        status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
      })
      : response("private malformed manifest", "application/json"));
    const rows = await check(request);
    expect(request).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledOnce();
    expect(rows.map(row => row.error)).toEqual([
      "HTTP 503, text/plain (attendu HTTP 200 JSON)",
      "HTTP 200, application/json — JSON invalide",
    ]);
    expect(JSON.stringify(rows)).not.toContain("private");
  });

  it("does not report success if matching manifests refer to a missing JavaScript entry", async () => {
    const request = serve((origin, path) => origin === sites[1] && path === entry
      ? response("Not found", "text/plain", 404) : undefined);
    const rows = await check(request);
    const failed = rows.filter(result => result.error);
    expect(failed).toHaveLength(1);
    expect(failed[0].url).toBe(sites[1] + entry);
    expect(failed[0].error).toContain("404");
  });

  it("does not confuse a 200 HTML fallback with the lazy account bundle", async () => {
    const request = serve((origin, path) => origin === sites[0] && path === owned
      ? response("<!doctype html><html>SPA</html>", "text/html") : undefined);
    const failed = (await check(request)).filter(result => result.error);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ url: sites[0] + owned });
  });

  it("rejects a different main entry on the other public origin despite matching manifests", async () => {
    const alternate = "/assets/index-Older123.js";
    const request = serve((origin, path) => {
      if (origin !== sites[1]) return;
      if (pages.includes(path)) return response(html.replace(entry, alternate), "text/html");
      if (path === alternate) return response(js, "application/javascript");
    });
    expect((await check(request)).filter(row => row.error)).toEqual([
      { url: sites[1] + alternate, error: expect.stringContaining("différents") },
    ]);
  });

  it.each([entry, owned, admin])("rejects different JavaScript bytes at the same asset path %s", async asset => {
    const request = serve((origin, path) => {
      if (origin === sites[1] && path === asset) {
        const body = asset === entry ? js : "export default function Workspace() {}";
        return response(body + "\n// prior compiled release", "application/javascript");
      }
    });
    expect((await check(request)).filter(row => row.error)).toEqual([
      { url: sites[1] + asset, error: expect.stringContaining("différents") },
    ]);
  });

  it("rejects changing manifests even when all HTML and assets were healthy", async () => {
    const request = serve((origin, path, count) =>
      origin === sites[1] && path === manifest && count === 2 ? Response.json({ sha: prior }) : undefined);
    const failed = (await check(request)).filter(result => result.error);
    expect(failed).toHaveLength(1);
    expect(failed[0].phase).toContain("après");
    expect(failed[0].error).toContain(prior);
  });

  it("does not follow an external script or fetch assets after an initially mismatching manifest", async () => {
    const untrusted = serve((origin, path) => origin === sites[1] && path === "/compte"
      ? response('<script type="module" src="https://elsewhere.invalid/assets/index-Abcd1234.js"></script>', "text/html")
      : undefined);
    expect((await check(untrusted)).some(result => result.error)).toBe(true);
    expect(untrusted.mock.calls.map(([url]) => url).some(url => url.includes("elsewhere.invalid"))).toBe(false);
    const mismatch = serve((origin, path) =>
      origin === sites[0] && path === manifest ? Response.json({ sha: prior }) : undefined);
    expect((await check(mismatch)).some(result => result.error)).toBe(true);
    expect(mismatch.mock.calls.map(([url]) => url)).toEqual(sites.map(site => site + manifest));
  });

  it("keeps Web and API SHA expectations distinct when both are requested", async () => {
    const web = serve();
    const otherApi = vi.fn(apiResponse);
    const rows = await runCli(["--web-sha", sha, "--api-sha", prior], (url: string, options: RequestInit) =>
      isApi(url) ? otherApi(url) : web(url, options));
    expect(rows.every(result => result.error === null)).toBe(true);
    expect(web).toHaveBeenCalledTimes(28);
    expect(otherApi.mock.calls.filter(([url]) => url.endsWith("/release"))).toHaveLength(8);
  });

  it.each(["/claim", "/me/directory-preferences"])(
    "rejects a Web change while %s is still pending",
    async suffix => {
      let finished = false;
      const web = serve((origin, path) =>
        origin === sites[1] && path === manifest && finished ? Response.json({ sha: prior }) : undefined);
      const place = "00000000-0000-4000-8000-000000000001";
      const rows = await runCli(["--web-sha", sha, "--api-sha", prior, "--claim-routes", place],
        async (url: string, options: RequestInit) => {
          if (!isApi(url)) return web(url, options);
          if (url.startsWith(sites[1] + "/") && url.endsWith(suffix)) {
            // Allow every immediate asset response to settle before this route completes.
            await new Promise(resolve => setTimeout(resolve, 0));
            finished = true;
          }
          return apiResponse(url);
        });
      expect(finished).toBe(true);
      expect(rows.filter(row => row.error)).toEqual([
        { url: sites[1] + manifest, phase: expect.stringContaining("après"), error: expect.stringContaining(prior) },
      ]);
    },
  );

  it("reads both initial Web manifests before the first route even without an API SHA", async () => {
    const finished = new Set<string>();
    let initialSites: string[] | undefined;
    const web = serve();
    const rows = await runCli(["--web-sha", sha, "--claim-routes", "00000000-0000-4000-8000-000000000001"],
      async (url: string, options: RequestInit) => {
        if (!isApi(url)) {
          const result = await web(url, options);
          if (url.endsWith(manifest)) finished.add(new URL(url).origin);
          return result;
        }
        initialSites ??= [...finished].sort();
        return apiResponse(url);
      });
    expect(rows.every(row => !row.error)).toBe(true);
    expect(initialSites).toEqual(sites);
  });

  it("still diagnoses API failures when the initial Web manifest is wrong", async () => {
    const web = serve((_origin, path) => path === manifest ? Response.json({ sha: prior }) : undefined);
    const rows = await runCli(["--web-sha", sha, "--api-sha", prior], async (url: string, options: RequestInit) => {
      if (!isApi(url)) return web(url, options);
      if (url.endsWith("/me/directory-preferences")) return new Response(null, { status: 503 });
      return apiResponse(url);
    });
    expect(web).toHaveBeenCalledTimes(2);
    expect(rows.filter(row => row.error?.includes("SHA Web reçu"))).toHaveLength(2);
    expect(rows.filter(row => row.error?.includes("HTTP 503"))).toHaveLength(3);
    expect(rows.filter(row => row.url.endsWith("/release") && !row.error)).toHaveLength(8);
  });

  it("does not accept different main entries on the homepage and account route", async () => {
    const request = serve((origin, path) => origin === sites[1] && path === "/compte"
      ? response(html.replace("DqEWR2Ix", "Older123"), "text/html")
      : undefined);
    expect((await check(request)).some(result => result.error)).toBe(true);
    expect(request.mock.calls.some(([url]) => url.includes("Older123"))).toBe(false);
  });

  it("rejects an older merchant entry when the manifests and other routes agree", async () => {
    const merchant = "/merchant/guest-manager";
    const request = serve((origin, path) => origin === sites[0] && path === merchant
      ? response(html.replace("DqEWR2Ix", "Older123"), "text/html")
      : undefined);
    const findings = (await check(request)).filter(result => result.error);
    expect(findings).toEqual([{ url: sites[0] + merchant, error: expect.stringContaining("différentes") }]);
    expect(request.mock.calls.some(([url]) => url.includes("Older123"))).toBe(false);
  });

  it("keeps the other module comparisons aligned when the history asset is missing", async () => {
    const history = assets[1];
    const request = serve((origin, path) => {
      if (origin === sites[0] && path === history) return response("Introuvable", "text/plain", 404);
      if (origin === sites[1] && path === admin) return response("export const other = true;", "text/javascript");
    });
    expect((await check(request)).filter(row => row.error)).toEqual([
      { url: sites[0] + history, error: expect.stringContaining("404") },
      { url: sites[1] + admin, error: expect.stringContaining("différents") },
    ]);
  });

  it("requires a complete SHA and refuses ambiguous arguments without making requests", async () => {
    const request = serve();
    await expect(runCli(["--web-sha", "4157b63"], request)).rejects.toThrow();
    await expect(runCli(["--web-sha", sha, "--web-sha", prior], request)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});
