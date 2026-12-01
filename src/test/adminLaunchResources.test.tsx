import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminLaunchStatus from "@/pages/admin/AdminLaunchStatus";

vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const labels = ["Manifest (/manifest.webmanifest)", "robots.txt", "sitemap.xml"];
const paths = ["/manifest.webmanifest", "/robots.txt", "/sitemap.xml"];
const docs = ["/privacy", "/terms", "/cookies", "/account-deletion-policy", "/support-policy"];
const manifest = JSON.stringify({ name: "QMAPS", start_url: "/", icons: [{ src: "/icons/icon-192.png" }] });
const content = (body: string, type: string, status = 200) => new Response(body, { status, headers: { "Content-Type": type } });
const sitemap = '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://qmaps.ca/</loc></url></urlset>';
const fetchAsset = vi.fn();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchAsset);
  fetchAsset.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const row = (label: string) => [...host.querySelectorAll("span,a")].find(el => el.textContent === label)?.parentElement;

async function mount(replies: Record<string, () => Response>) {
  fetchAsset.mockImplementation(async (path: string) => replies[path]?.() ?? content("<html><main>Application QMAPS</main></html>", "text/html"));
  await act(async () => root.render(<AdminLaunchStatus />));
}

describe("Classic launch resource verification", () => {
  it("does not accept the SPA shell as an available asset or a verified legal page", async () => {
    await mount({});
    for (const label of labels) expect(row(label)).toHaveTextContent("Manquant");
    for (const path of docs) {
      expect(row(path)).toHaveTextContent("Vérif. manuelle");
      expect(row(path)?.querySelector("a")).toHaveAttribute("href", path);
    }
    expect(fetchAsset.mock.calls.map(([path]) => path)).toEqual(paths);
  });

  it("rejects 200 documents without the expected manifest, robots or sitemap contents", async () => {
    await mount({
      "/manifest.webmanifest": () => content("{}", "application/manifest+json"),
      "/robots.txt": () => content("User-agent:\nAllow: /", "text/plain"),
      "/sitemap.xml": () => content('<feed xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"/>', "application/xml"),
    });
    for (const label of labels) expect(row(label)).toHaveTextContent("Manquant");
  });

  it("reports standard complete assets and limits the check to anonymous direct reads", async () => {
    await mount({
      "/manifest.webmanifest": () => content(manifest, "application/json; charset=utf-8"),
      "/robots.txt": () => content("User-agent: *\nAllow: /\n", "text/plain"),
      "/sitemap.xml": () => content(sitemap, "text/xml; charset=utf-8"),
    });
    for (const label of labels) expect(row(label)).toHaveTextContent("OK");
    for (const path of paths) expect(fetchAsset).toHaveBeenCalledWith(path, expect.objectContaining({ method: "GET", credentials: "omit", redirect: "error", cache: "no-store" }));
  });

  it("accepts a sitemap index without claiming that an unavailable asset is missing", async () => {
    await mount({
      "/manifest.webmanifest": () => { throw new TypeError("Réseau indisponible"); },
      "/sitemap.xml": () => content('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://qmaps.ca/sitemap-1.xml</loc></sitemap></sitemapindex>', "application/xml"),
    });
    expect(row("Manifest (/manifest.webmanifest)")).toHaveTextContent("Inconnu");
    expect(row("sitemap.xml")).toHaveTextContent("OK");
  });

  it("does not certify a partial or redirected response even with the right payload", async () => {
    await mount({
      "/manifest.webmanifest": () => content(manifest, "application/manifest+json", 206),
      "/robots.txt": () => {
        const response = content("User-agent: *\nAllow: /", "text/plain");
        Object.defineProperty(response, "redirected", { value: true });
        return response;
      },
      "/sitemap.xml": () => content(sitemap, "text/html"),
    });
    for (const label of labels) expect(row(label)).toHaveTextContent("Manquant");
  });
});
