import { MONTREAL_SITEMAP_REVIEW } from "../../scripts/reviewed-sitemap-pilot.mjs";
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PWA_ASSETS } from "@/lib/launchChecks";

/**
 * Phase 12F — Static SEO/PWA asset smoke tests.
 *
 * Asserts that the static files crawlers and app stores need are present
 * and minimally well-formed. Behavioural SEO/SSR coverage is documented in
 * docs/launch-checklist.md.
 */

const readPublic = (file: string) =>
  readFileSync(resolve(__dirname, "..", "..", "public", file), "utf8");

describe("seo: robots.txt", () => {
  const robots = readPublic("robots.txt");

  it("references the sitemap", () => {
    expect(robots).toMatch(/Sitemap:\s*\S*\/sitemap\.xml/i);
  });

  it("allows public crawling", () => {
    expect(robots).toMatch(/User-agent:\s*\*/i);
    expect(robots).toMatch(/Allow:\s*\//i);
  });

  it("points crawlers to the production sitemap", () => {
    expect(robots).toContain("Sitemap: https://qmaps.ca/sitemap.xml");
  });

  it("uses the wildcard exclusions for major search crawlers", () => {
    expect(robots).not.toMatch(/User-agent:\s*(Googlebot|Bingbot)/i);
    for (const path of ["/admin", "/merchant", "/settings", "/notifications", "/reset-password"]) {
      expect(robots).toContain(`Disallow: ${path}`);
    }
  });
});

describe("seo: sitemap.xml", () => {
  const sitemap = readPublic("sitemap.xml");

  it("uses only the canonical production domain", () => {
    expect(sitemap).toContain("<loc>https://qmaps.ca/</loc>");
    expect(sitemap).not.toContain("lovable.app");
  });

  it("ships every exact reviewed Montréal pilot link once", () => {
    const ids = Object.keys(MONTREAL_SITEMAP_REVIEW);
    expect(ids).toHaveLength(15);
    for (const id of ids) {
      const link = `<loc>https://qmaps.ca/business/${id}?annuaire=qmaps</loc>`;
      expect(sitemap.split(link)).toHaveLength(2);
    }
  });

  it("does not submit mutable search results for indexing", () => {
    expect(sitemap).not.toContain("https://qmaps.ca/search");
    expect(sitemap).toContain("https://qmaps.ca/services");
  });

  it("includes published owned listings as canonical visitor URLs and no examples", () => {
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
    expect(new Set(locs).size).toBe(locs.length);
    for (const loc of locs) {
      expect(new URL(loc).origin).toBe("https://qmaps.ca");
      if (new URL(loc).pathname.startsWith("/business/")) expect(new URL(loc).search).toBe("?annuaire=qmaps");
    }
    expect(sitemap).not.toContain("a9bf0001-0000-4000-8000-00000000000");
  });
});

describe("pwa: manifest.json", () => {
  const manifest = JSON.parse(readPublic("manifest.json")) as Record<
    string,
    unknown
  >;

  it("references the public JSON endpoint in both HTML and the launch panel", () => {
    const html = readFileSync(resolve(__dirname, "..", "..", "index.html"), "utf8");
    expect(html).toMatch(/<link rel="manifest" href="\/manifest\.json"/);
    expect(PWA_ASSETS.find(asset => asset.id === "manifest")?.path).toBe("/manifest.json");
    expect(JSON.parse(readPublic("manifest.json"))).toMatchObject({ start_url: "/", scope: "/" });
  });

  it("has required top-level fields", () => {
    expect(manifest.name).toBeTruthy();
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBeTruthy();
  });

  it("declares at least one icon", () => {
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect((manifest.icons as unknown[]).length).toBeGreaterThan(0);
  });
});


describe("production domain and sitemap", () => {
  it("uses qmaps.ca and never the legacy preview host", () => {
    const sitemap = readPublic("sitemap.xml");
    const robots = readPublic("robots.txt");
    expect(sitemap).toContain("https://qmaps.ca/");
    expect(sitemap).not.toContain("lovable.app");
    expect(robots).toContain("Sitemap: https://qmaps.ca/sitemap.xml");
  });

  it("does not publicly index user, merchant or admin pages", () => {
    const sitemap = readPublic("sitemap.xml");
    for (const route of ["/admin", "/merchant", "/settings", "/notifications", "/collections", "/projects", "/talk", "/events"]) {
      expect(sitemap).not.toContain("<loc>https://qmaps.ca" + route);
    }
  });
});
