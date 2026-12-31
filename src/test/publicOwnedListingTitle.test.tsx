import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicOwnedListing from "@/components/business/PublicOwnedListing";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedGallery", () => ({
  default: ({ publicCredentials }: { publicCredentials?: string }) => <div data-gallery-credentials={publicCredentials} />,
}));
vi.mock("@/components/account/OwnedReviews", () => ({
  default: ({ publicCredentials }: { publicCredentials?: string }) => <div data-reviews-credentials={publicCredentials} />,
}));

let host: HTMLElement;
let root: Root;
let cache: QueryClient;
const accountPath = "/api/v1/browser/me";
const municipalSource = "https://www.donneesquebec.ca/recherche/dataset/vmtl-etablissements-alimentaires";
const ccByLicense = "https://creativecommons.org/licenses/by/4.0/deed.fr";
const municipalImport = {
  source: "mtl_food", external_id: "013724", licence: "CC-BY-4.0", cohort: "mtl-2026-11-27-v1",
};
const placePath = (id: string) => "/api/v1/browser/places/" + id;
const postsPath = (id: string) => placePath(id) + "/posts";
const directoryPath = (id: string) => "/api/v1/browser/directory/" + id;
const postsHeading = () => [...host.querySelectorAll("h2")]
  .find(heading => heading.textContent === "Actualités du commerce");
const historySection = () => host.querySelector('section[aria-label="Histoire du commerce"]');
const contactSection = () => host.querySelector('section[aria-label="Coordonnées du commerce"]');
const weeklyHoursSection = () => host.querySelector('section[aria-label="Horaires habituels"]');
const specialHoursSection = () => host.querySelector('section[aria-label="Heures spéciales"]');
const firstPostId = "ad427a44-0e91-4eb3-ae68-017b7380b7e5";
const secondPostId = "d6abc6c3-cbba-4a69-9dd0-194f52552068";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function showPlace(id: string) {
  const fetchPlace = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => url === accountPath
    ? Promise.resolve(Response.json({ error: "Connexion requise" }, { status: 401 }))
    : url.endsWith("/guest-settings") ? Promise.resolve(Response.json({ waitlist: false })) : fetchPlace(url, options));
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }}>
    <PublicOwnedListing id={id} legacyUnavailable={false} retryLegacy={vi.fn()} />
  </MemoryRouter></QueryClientProvider>));
}

describe("public QMAPS detail", () => {
  it("offers a retry for the exact listing after the detail stops responding", async () => {
    vi.useFakeTimers();
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const request = vi.fn(async (url: string, _options: RequestInit) => url === placePath(id)
      ? Response.json({ id, name: "Commerce de recette", city: "Montréal" }) : Response.json([]))
      .mockImplementationOnce(() => new Promise(() => {}));
    vi.stubGlobal("fetch", request);
    await showPlace(id);
    expect(host).toHaveTextContent("Chargement de la fiche…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host.querySelector("h1")).toHaveTextContent("Impossible de charger la fiche");
    expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(host.querySelector("h1")).toHaveTextContent("Commerce de recette");
    expect(request.mock.calls.filter(([url]) => url === placePath(id)).map(([, options]) => options.credentials))
      .toEqual(["same-origin", "same-origin"]);
  });

  it.each([["temporarily_closed", "Temporairement fermé"], ["seasonal", "Saisonnier / En pause"],
    ["open", null], ["hidden", null], [undefined, null]] as const)("shows only a verified public operating status (%s)", async (status, copy) => {
    const id = "e01de00e-6de9-5663-b09b-18284e356a83";
    const requests = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.method).toBe("GET");
      if (url === placePath(id)) return Response.json({ id, name: "Commerce de recette", city: "Montréal", operating_status: status });
      return Response.json([]);
    });
    vi.stubGlobal("fetch", requests);
    await showPlace(id);
    const banner = host.querySelector('[aria-label="État d’activité du commerce"]');
    if (copy) expect(banner).toHaveTextContent(copy);
    else expect(banner).toBeNull();
    expect(host).not.toHaveTextContent("Ouvert maintenant");
    expect(requests.mock.calls.some(([path]) => path.endsWith("/operating-status"))).toBe(false);
  });

  it("uses only the exact public listing coordinates for a directions link", async () => {
    const id = "e01de00e-6de9-5663-b09b-18284e356a83";
    const request = vi.fn(async (url: string, _options: RequestInit) => Response.json(url === postsPath(id)
      ? [] : { id, name: "PPP Pizzeria", city: "Montréal", address: "6280 Av Somerled",
        latitude: 45.4705921, longitude: -73.6353129 }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    const directions = [...host.querySelectorAll("a")].find(link => link.textContent === "Itinéraire dans Google Maps");
    expect(directions).toHaveAttribute("href", "https://www.google.com/maps/dir/?api=1&destination=45.4705921%2C-73.6353129");
    expect(directions).toHaveAttribute("target", "_blank");
    expect(directions).toHaveAttribute("rel", "noopener noreferrer");
    expect(host.querySelector("iframe")).toBeNull();
    expect(request.mock.calls.every(([url, options]) => url.startsWith("/api/v1/browser/") && options.method === "GET")).toBe(true);
  });

  it.each([
    ["missing", null, null],
    ["partial", 45.4705921, null],
    ["strings", "45.4705921", "-73.6353129"],
    ["origin", 0, 0],
    ["previous Montréal default", 45.5017, -73.5673],
    ["outside Québec envelope", 43.6426, -79.3871],
    ["swapped", -73.6353129, 45.4705921],
  ])("does not guess directions for %s coordinates", async (_label, latitude, longitude) => {
    const id = "e01de00e-6de9-5663-b09b-18284e356a83";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === postsPath(id)
      ? [] : { id, name: "PPP Pizzeria", city: "Montréal", address: "6280 Av Somerled", latitude, longitude })));
    await showPlace(id);

    expect(host.querySelector("h1")).toHaveTextContent("PPP Pizzeria");
    expect(host).toHaveTextContent("6280 Av Somerled");
    expect(host.querySelector('a[href*="google.com/maps/dir"]')).toBeNull();
  });

  it("does not expose directions from coordinates returned for a different place", async () => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === postsPath(id)
      ? [] : { id: "e01de00e-6de9-5663-b09b-18284e356a83", name: "Autre fiche", city: "Montréal",
        latitude: 45.4705921, longitude: -73.6353129 })));
    await showPlace(id);

    expect(host.querySelector('a[href*="google.com/maps/dir"]')).toBeNull();
  });

  it.each([
    ["both contacts", "+1 (514) 555-0123", "shop.example.invalid/menu", "tel:+15145550123", "https://shop.example.invalid/menu"],
    ["phone alone", "514\u00a0555-0123", "javascript:alert(1)", "tel:5145550123", null],
    ["website alone", "514-555-0123;ext=12", "http://shop.example.invalid/menu", null, "http://shop.example.invalid/menu"],
  ] as const)("shows %s from the exact public detail, without a separate contact request", async (_label, phone, website, tel, web) => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const request = vi.fn(async (url: string, _options: RequestInit) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Commerce de recette", city: "Montréal", phone, website,
        claim_contact: "Contact privé de recette" }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    const section = contactSection();
    expect(section).not.toBeNull();
    const phoneLink = section?.querySelector('a[href^="tel:"]') ?? null;
    const siteLink = section?.querySelector('a[href^="http"]') ?? null;
    if (tel) {
      expect(phoneLink).toHaveAttribute("href", tel);
      expect(phoneLink).toHaveTextContent(/^Appeler le /);
    } else expect(phoneLink).toBeNull();
    if (web) {
      expect(siteLink).toHaveTextContent("Visiter le site web");
      expect(siteLink).toHaveAttribute("href", web);
      expect(siteLink).toHaveAttribute("target", "_blank");
      expect(siteLink).toHaveAttribute("rel", "noopener noreferrer");
    } else expect(siteLink).toBeNull();
    expect(section?.querySelectorAll("a")).toHaveLength(tel && web ? 2 : 1);
    expect(host).not.toHaveTextContent("Contact privé de recette");
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([[placePath(id), "GET"], [directoryPath(id), "GET"], [postsPath(id), "GET"]]);
  });

  it.each([
    ["older responses", undefined, undefined],
    ["blank fields", " ", "\t"],
    ["incorrect types", 5145550123, { href: "https://shop.example.invalid/" }],
    ["unusable legacy fields", "Ancien numéro non confirmé", "ftp://shop.example.invalid"],
    ["post-dial instructions and embedded credentials", "5145550123,12", "https://user:pass@shop.example.invalid"],
    ["control characters and a protocol-relative URL", "5145550123\n", "//shop.example.invalid"],
    ["an invalid phone and a non-web scheme", "+0 (514) 555-0123", "data:text/plain,hello"],
  ] as const)("keeps the listing available without unsafe or missing contact links for %s", async (_label, phone, website) => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Commerce de recette", city: "Montréal", phone, website })));
    await showPlace(id);

    expect(host.querySelector("h1")).toHaveTextContent("Commerce de recette");
    expect(contactSection()).toBeNull();
    expect(host.querySelector('a[href^="tel:"]')).toBeNull();
  });

  it.each([
    ["a different listing", "e01de00e-6de9-5663-b09b-18284e356a83", 200],
    ["a private or missing listing", "1944a6d1-a00d-49b9-84b0-c480074e3f26", 404],
  ] as const)("does not render contact fields for %s", async (_label, returnedId, status) => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === postsPath(id) ? Response.json([]) : Response.json({
      id: returnedId, name: "Autre commerce", city: "Montréal", phone: "514-555-0123", website: "https://shop.example.invalid/",
    }, { status })));
    await showPlace(id);

    expect(contactSection()).toBeNull();
    expect(host.querySelector('a[href^="tel:"], a[href="https://shop.example.invalid/"]')).toBeNull();
  });

  it("shows the exact listing’s weekly hours and sorted Québec civil-date exceptions without a separate hours request", async () => {
    // It is still January 1 in Québec even though the UTC date is January 2.
    vi.setSystemTime(new Date("2027-01-02T02:00:00Z"));
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const closed = { closed: true, blocks: [] };
    const overnight = { closed: false, blocks: [{ open: "18:00", close: "03:00" }] };
    const split = { closed: false, blocks: [{ open: "10:00", close: "12:00" }, { open: "13:00", close: "17:00" }] };
    const request = vi.fn(async (url: string, _options: RequestInit) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Commerce de recette", city: "Montréal", is_open: true,
        hours_json: { friday: overnight, monday: { ...split, note: "Note hebdomadaire non affichée" },
          tuesday: closed, thursday: { closed: false, blocks: [] } },
        special_hours: {
          "2027-01-03": split, "2026-12-31": closed, "2027-02-30": closed,
          "2027-01-02": { ...overnight, note: "Note datée non affichée" }, "2027-01-01": closed,
        },
      }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    expect([...weeklyHoursSection()?.querySelectorAll("dt") ?? []].map(day => day.textContent)).toEqual(["Lundi", "Mardi", "Vendredi"]);
    expect([...weeklyHoursSection()!.querySelectorAll("dd")].map(day => day.textContent)).toEqual([
      "10:00 – 12:00, 13:00 – 17:00", "Fermé", "18:00 – 03:00 (lendemain)",
    ]);
    expect([...specialHoursSection()!.querySelectorAll("time")].map(date => [date.dateTime, date.textContent])).toEqual([
      ["2027-01-01", "1 janvier 2027"], ["2027-01-02", "2 janvier 2027"], ["2027-01-03", "3 janvier 2027"],
    ]);
    expect([...specialHoursSection()!.querySelectorAll("dd")].map(day => day.textContent)).toEqual([
      "Fermé", "18:00 – 03:00 (lendemain)", "10:00 – 12:00, 13:00 – 17:00",
    ]);
    expect(host).not.toHaveTextContent(/ouvert maintenant|fermé maintenant|Note hebdomadaire non affichée|Note datée non affichée/i);
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([[placePath(id), "GET"], [directoryPath(id), "GET"], [postsPath(id), "GET"]]);
  });

  it.each([
    ["usual hours alone", { monday: { closed: true, blocks: [] } }, undefined, true, false],
    ["a date alone", undefined, { "2027-01-01": { closed: true, blocks: [] } }, false, true],
    ["older API fields", undefined, undefined, false, false],
    ["cleared fields", null, null, false, false],
    ["unexpected array fields", [], [], false, false],
    ["malformed times or closure flags", { monday: { closed: false, blocks: [{ open: "09:00", close: "09:00" }] } },
      { "2027-01-01": { closed: "true", blocks: [] } }, false, false],
  ] as const)("keeps the listing readable with %s", async (_label, hours_json, special_hours, weekly, special) => {
    vi.setSystemTime(new Date("2027-01-01T12:00:00Z"));
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Commerce de recette", city: "Montréal", hours_json, special_hours, is_open: false })));
    await showPlace(id);

    expect(host.querySelector("h1")).toHaveTextContent("Commerce de recette");
    expect(Boolean(weeklyHoursSection())).toBe(weekly);
    expect(Boolean(specialHoursSection())).toBe(special);
    expect(host).not.toHaveTextContent(/ouvert maintenant|fermé maintenant/i);
  });

  it("shows the matching public history as plain text with its founding year and no private fields", async () => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const opening = 'Notre histoire\n<b data-preview="history">Depuis Montréal</b> ';
    const story = opening + "é".repeat(2000 - Array.from(opening).length - 1) + "🏪";
    const request = vi.fn(async (url: string) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Commerce de recette", city: "Montréal", founding_year: 1985, business_history: story,
        owner_notes: "Note privée de recette" }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    const section = historySection();
    expect(section).not.toBeNull();
    expect(section).toHaveTextContent("Fondé en 1985");
    expect(section?.textContent).toContain(story);
    expect(section?.querySelector('[data-preview="history"]')).toBeNull();
    expect(host).not.toHaveTextContent("Note privée de recette");
    expect(request.mock.calls.map(([url]) => url)).toEqual([placePath(id), directoryPath(id), postsPath(id)]);
  });

  it.each([
    ["year only", 1985, null, "Fondé en 1985"],
    ["story only", null, "Une histoire locale.", "Une histoire locale."],
  ] as const)("displays %s on the canonical public listing", async (_label, founding_year, business_history, visible) => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Commerce de recette", city: "Montréal", founding_year, business_history })));
    await showPlace(id);

    expect(historySection()).toHaveTextContent(visible);
  });

  it.each([
    ["older responses without history", undefined, undefined],
    ["blank history", null, " \n\t "],
    ["incorrect types", "1985", ["Une histoire"]],
    ["values outside the allowed range", new Date().getFullYear() + 1, "a".repeat(2001)],
    ["control characters", 1985.5, "Texte\u0001non valable"],
  ] as const)("does not render a history section for %s", async (_label, founding_year, business_history) => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Commerce de recette", city: "Montréal", founding_year, business_history })));
    await showPlace(id);

    expect(historySection()).toBeNull();
  });

  it.each([
    ["a different listing", 200, "e01de00e-6de9-5663-b09b-18284e356a83"],
    ["a private or missing listing", 404, "1944a6d1-a00d-49b9-84b0-c480074e3f26"],
    ] as const)("does not display history or hours for %s", async (_label, status, returnedId) => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === postsPath(id)
      ? Response.json([]) : Response.json({ id: returnedId, name: "Autre commerce", city: "Montréal",
        founding_year: 1985, business_history: "Historique hors périmètre",
        hours_json: { monday: { closed: true, blocks: [] } } }, { status })));
    await showPlace(id);

    expect(historySection()).toBeNull();
    expect(weeklyHoursSection()).toBeNull();
    expect(host).not.toHaveTextContent("Historique hors périmètre");
  });

  it("keeps the example identifiable without putting Démo in its title", async () => {
    const id = "a9bf0001-0000-4000-8000-000000000002";
    const fetchPlace = vi.fn(async (url: string, _options: RequestInit) => Response.json(url === postsPath(id)
      ? [{ id: firstPostId, title: "Actualité de démonstration", body: "Ce texte ne doit pas apparaître." }]
      : { id, name: "QMAPS Démo — Café du quartier", city: "Montréal", claimable: true,
        latitude: 45.4705921, longitude: -73.6353129, founding_year: 1985, business_history: "Récit de démonstration",
        phone: "514-555-0123", website: "https://shop.example.invalid/",
        hours_json: { monday: { closed: true, blocks: [] } } }));
    vi.stubGlobal("fetch", fetchPlace);
    await showPlace(id);

    expect(host.querySelector("h1")?.textContent).toBe("Café du quartier");
    expect(host.textContent).toContain("Fiche d’exemple");
    expect(host.querySelector('a[href*="onglet=avis"]')).toBeNull();
    expect(host.querySelector('a[href*="mode=revendication"]')).toBeNull();
    expect(host.querySelector('a[href*="google.com/maps/dir"]')).toBeNull();
    expect(document.title).not.toContain("Démo");
    expect(document.head.querySelector("meta[name='robots']")?.getAttribute("content")).toBe("noindex,follow");
    expect(postsHeading()).toBeUndefined();
    expect(host).not.toHaveTextContent("Actualité de démonstration");
    expect(historySection()).toBeNull();
    expect(contactSection()).toBeNull();
    expect(weeklyHoursSection()).toBeNull();
    expect(fetchPlace).toHaveBeenCalledExactlyOnceWith(placePath(id), expect.objectContaining({ method: "GET" }));
  });

  it("shows ON2GO credit and a shared kitchen without labeling a real listing as an example", async () => {
    const id = "e01de00e-6de9-5663-b09b-18284e356a83";
    const description = "Enseigne de restauration répertoriée à cette cuisine partagée de Notre-Dame-de-Grâce. Cuisine : Pizza. Source : ON2GO.ca.";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      id, name: "PPP Pizzeria", city: "Montréal", address: "6280 Av Somerled", description,
    })));
    await showPlace(id);

    expect(host.querySelector("h1")?.textContent).toBe("PPP Pizzeria");
    expect(host.textContent).toContain("6280 Av Somerled · Montréal");
    expect(host.textContent).toContain(description);
    expect(host.textContent).not.toContain("Fiche d’exemple");
    expect(host.textContent).not.toContain("Fiche de source municipale");
    expect(host.querySelector('[aria-label="Provenance de la fiche"]')).toBeNull();
    expect(host.querySelector('a[href="/compte?onglet=avis&fiche=' + id + '"]')?.textContent).toBe("Écrire un avis");
    expect(host.querySelector('a[href="/compte?fiche=' + id + '"]')).not.toBeNull();
    expect(host.querySelector('a[href*="mode=revendication"]')).toBeNull();
  });

  it.each([true, false, "true"])("only lets guests open the QMAPS claim flow for an explicitly eligible detail (%s)", async claimable => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const request = vi.fn(async (url: string, _options: RequestInit) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Restaurant Pilote", city: "Montréal", claimable }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    const claim = host.querySelector('a[href*="mode=revendication"]');
    if (claimable === true) {
      expect(claim).toHaveAttribute("href", `/compte?fiche=${id}&mode=revendication`);
      expect(claim).toHaveTextContent("Demander la gestion de cette fiche");
      expect(host).toHaveTextContent("vérifier votre demande");
    } else expect(claim).toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([placePath(id), directoryPath(id), postsPath(id)]);
    expect(host.querySelector('a[href*="onglet=avis"]')).not.toBeNull();
  });

  it("credits the Montréal municipal source without presenting the listing as verified", async () => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      id, name: "Restaurant Pilote", city: "Montréal", address: "123 rue Test",
      attributes: {
        qmaps_directory_import: { ...municipalImport, url: "https://untrusted.example/source" },
      },
    })));
    await showPlace(id);

    expect(host.querySelector("h1")?.textContent).toBe("Restaurant Pilote");
    expect(host).toHaveTextContent("123 rue Test · Montréal");
    expect(host).toHaveTextContent("Fiche de source municipale");
    expect(host).toHaveTextContent("Adaptation par FLEXS et QMAPS");
    expect(host).toHaveTextContent("Référence municipale 013724");
    expect(host.querySelector(`a[href="${municipalSource}"]`)).toHaveTextContent("Ville de Montréal");
    expect(host.querySelector(`a[href="${ccByLicense}"]`)).toHaveTextContent("CC BY 4.0");
    expect(host.querySelector('a[href="/downloads/flexs-quebec-osm-odbl.html"]')).toBeNull();
    expect(host).toHaveTextContent("Les horaires et l’exploitant actuel ne sont pas confirmés");
    expect(host).not.toHaveTextContent(/commerce vérifié|ouvert maintenant|fermé/i);
    expect(host.querySelector('a[href*="untrusted.example"]')).toBeNull();
    expect(host.querySelector('a[href="/compte?onglet=avis&fiche=' + id + '"]')).toHaveTextContent("Écrire un avis");
  });

  it.each([
    ["rbq", "rbq-12345678", "CC-BY-4.0", "Liste des licences actives", "https://www.donneesquebec.ca/recherche/dataset/licencesactives", "CC BY 4.0", ccByLicense],
    ["mtl_shops", "local-123456", "CC-BY-4.0", "Locaux commerciaux et statuts d’occupation", "https://www.donneesquebec.ca/recherche/dataset/vmtl-locaux-commerciaux", "CC BY 4.0", ccByLicense],
    ["opc", "opc-1234567", "CC-BY-4.0", "Liste des permis et des exemptions en vigueur", "https://www.donneesquebec.ca/recherche/dataset/liste-des-permis-actifs", "CC BY 4.0", ccByLicense],
    ["sit", "sit-1234567890", "CC-BY-4.0", "Ministère du Tourisme", "https://www.quebec.ca/tourisme-et-loisirs/services-industrie-touristique/accueil-et-informations-touristiques/systeme-information-touristique-quebec-sit-quebec", "CC BY 4.0", ccByLicense],
    ["shb", "6712973b-2214-4140-ac5a-580b9e470eff", "CC0-1.0", "Entreprendre Sherbrooke", "https://www.donneesquebec.ca/recherche/dataset/repertoire-des-entreprises", "CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/deed.fr"],
    ["osm", "node/123456", "ODbL-1.0", "© les contributeurs d’OpenStreetMap", "https://www.openstreetmap.org/copyright/fr", "ODbL 1.0", "https://opendatacommons.org/licenses/odbl/1-0/"],
  ])("credits the %s source with fixed links and no inferred details", async (source, reference, licence, label, url, licenceLabel, licenceUrl) => {
    const id = "869bbbea-37a4-4a76-b6aa-008232bda65c";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      id, name: "Commerce de recette", city: "Québec",
      attributes: {
        qmaps_directory_import: {
          source, external_id: reference, licence, url: "https://untrusted.example/source",
          licenceUrl: "https://untrusted.example/licence", label: "Crédit usurpé",
          datasetNoticeUrl: "https://untrusted.example/archive",
        },
      },
    })));
    await showPlace(id);

    const credit = host.querySelector('[aria-label="Provenance de la fiche"]');
    expect(credit).toHaveTextContent("Fiche de base issue d’une source publique");
    expect(credit).toHaveTextContent(`Référence de la source ${reference}`);
    expect(credit?.querySelector(`a[href="${url}"]`)).toHaveTextContent(label);
    expect(credit?.querySelector(`a[href="${licenceUrl}"]`)).toHaveTextContent(licenceLabel);
    const archiveNotice = credit?.querySelector('a[href="/downloads/flexs-quebec-osm-odbl.html"]');
    if (source === "osm") {
      expect(archiveNotice).toHaveTextContent("Archive ODbL et attribution");
      expect(credit?.querySelectorAll("a")).toHaveLength(3);
    } else {
      expect(archiveNotice).toBeNull();
      expect(credit?.querySelectorAll("a")).toHaveLength(2);
    }
    expect(credit).toHaveTextContent("Adaptation par FLEXS et QMAPS. Les horaires et l’exploitant actuel ne sont pas confirmés.");
    expect(host.querySelector("header p")).toHaveTextContent(/^Québec$/);
    expect(host).not.toHaveTextContent(/commerce vérifié|ouvert maintenant|fermé|télécharger la base|crédit usurpé/i);
    expect(host.querySelector('a[href*="untrusted.example"]')).toBeNull();
  });

  it.each([
    ["missing metadata", undefined],
    ["another source", { source: "on2go.ca", external_id: "013724", licence: "CC-BY-4.0" }],
    ["invalid reference", { ...municipalImport, external_id: "ref-013724" }],
    ["invalid licence", { ...municipalImport, licence: "ODbL-1.0" }],
    ["prototype key", { source: "__proto__", licence: "CC-BY-4.0", external_id: "111" }],
    ["wrong source licence", { source: "osm", licence: "CC-BY-4.0", external_id: "node/123" }],
    ["a numeric rather than textual reference", { source: "rbq", licence: "CC-BY-4.0", external_id: 123 }],
    ["a blank reference", { source: "opc", licence: "CC-BY-4.0", external_id: " " }],
    ["an oversized reference", { source: "sit", licence: "CC-BY-4.0", external_id: "r".repeat(241) }],
    ["markup in a reference", { source: "shb", licence: "CC0-1.0", external_id: "<script>" }],
    ["an array marker", ["osm", "ODbL-1.0", "node/123"]],
  ])("does not add source credit with %s", async (_label, marker) => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      id, name: "Commerce sans crédit municipal", city: "Montréal",
      attributes: { qmaps_directory_import: marker },
    })));
    await showPlace(id);

    expect(host).toHaveTextContent("Commerce sans crédit municipal");
    expect(host.querySelector('[aria-label="Provenance de la fiche"]')).toBeNull();
    expect(host.querySelector(`a[href="${municipalSource}"]`)).toBeNull();
    expect(host.querySelector(`a[href="${ccByLicense}"]`)).toBeNull();
  });

  it("reopens the public detail as a guest after the browser session expires", async () => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (options.credentials === "same-origin") return Response.json({ error: "Session expirée" }, { status: 401 });
      if (url === postsPath(id)) {
        return Response.json([{ id: firstPostId, title: "Nouvelle du commerce", body: "Horaire spécial." }]);
      }
      return Response.json({ id, name: "Mon Commerce", city: "Montréal",
        hours_json: { monday: { closed: false, blocks: [{ open: "09:00", close: "17:00" }] } } });
    });
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    expect(host.querySelector("h1")?.textContent).toBe("Mon Commerce");
    expect(request.mock.calls.map(([url, options]) => [url, options.method, options.credentials])).toEqual([
      [placePath(id), "GET", "same-origin"],
      [placePath(id), "GET", "omit"],
      [directoryPath(id), "GET", "omit"],
      [postsPath(id), "GET", "omit"],
    ]);
    expect(postsHeading()).toBeDefined();
    expect(host).toHaveTextContent("Nouvelle du commerce");
    expect(weeklyHoursSection()).toHaveTextContent("09:00 – 17:00");
    expect(host.querySelector("[data-gallery-credentials=omit]")).not.toBeNull();
    expect(host.querySelector("[data-reviews-credentials=omit]")).not.toBeNull();
  });

  it("exposes only the separate HTTPS destination saved on a published post", async () => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const title = '<b data-preview="post">Nouvelle adresse</b>';
    const body = 'En savoir plus : <a href="https://example.invalid/read">lire ici</a>';
    const request = vi.fn(async (url: string, _options: RequestInit) => Response.json(url === postsPath(id)
      ? [{ id: firstPostId, title, body, link_url: "https://example.invalid/extra" }]
      : { id, name: "Mon Commerce", city: "Montréal" }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    expect(postsHeading()).toBeDefined();
    expect(host).toHaveTextContent(title);
    expect(host).toHaveTextContent(body);
    expect(host.querySelector('b[data-preview="post"], a[href="https://example.invalid/read"]')).toBeNull();
    const link = host.querySelector('article a[href="https://example.invalid/extra"]');
    expect(link).toHaveTextContent("En savoir plus");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(request).toHaveBeenCalledWith(postsPath(id), expect.objectContaining({
      method: "GET", credentials: "same-origin", signal: expect.any(AbortSignal),
    }));
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it.each([undefined, "open", "temporarily_closed", "seasonal"])("shows the merchant’s separate storefront button on a public listing (%s)", async status => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const action = { title: "Commander à la boutique", body: "Voyez le catalogue du commerce.", link_url: "https://shop.example.invalid/catalogue" };
    const request = vi.fn(async (url: string, _options: RequestInit) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Mon Commerce", city: "Montréal", operating_status: status, storefront_action: action }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    const link = host.querySelector(`a[href="${action.link_url}"]`);
    expect(link).toHaveTextContent(action.title);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(host).toHaveTextContent(action.body);
    expect(postsHeading()).toBeUndefined();
    expect(request.mock.calls.map(([url]) => url)).toEqual([placePath(id), directoryPath(id), postsPath(id)]);
  });

  it.each([null, "hidden", "permanently_closed"])("ignores a stale storefront action outside the directory (%s)", async status => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const action = { title: "Commander", body: "Ancienne offre", link_url: "https://shop.example.invalid/" };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === placePath(id) ? {
      id, name: "Mon Commerce", city: "Montréal", operating_status: status, storefront_action: action,
    } : [])));
    await showPlace(id);

    expect(host.querySelector("h1")).toHaveTextContent("Mon Commerce");
    expect(host).not.toHaveTextContent(action.title);
    expect(host).not.toHaveTextContent(action.body);
    expect(host.querySelector(`a[href="${action.link_url}"]`)).toBeNull();
  });

  it.each(["older API", "unsupported link", "example listing"])("does not render a storefront button for %s", async mode => {
    const id = mode === "example listing" ? "a9bf0001-0000-4000-8000-000000000002" : "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const action = { title: "Action de recette", body: "Ne s’affiche pas.", link_url: mode === "unsupported link" ? "http://shop.example.invalid" : "https://shop.example.invalid/" };
    const name = mode === "example listing" ? "QMAPS Démo — Café du quartier" : "Mon Commerce";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === postsPath(id) ? [] : {
      id, name, city: "Montréal", storefront_action: mode === "older API" ? undefined : action,
    })));
    await showPlace(id);

    expect(host).not.toHaveTextContent(action.title);
    expect(host).not.toHaveTextContent(action.body);
    expect(host.querySelector('a[href*="shop.example.invalid"]')).toBeNull();
    expect(host.querySelector("h1")).not.toBeNull();
  });

  it.each([undefined, null, "http://example.invalid/menu", 42])("keeps old posts readable without a supported destination (%s)", async linkUrl => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const request = vi.fn(async (url: string) => Response.json(url === postsPath(id)
      ? [{ id: firstPostId, title: "Menu du jour", body: "Servi à midi.", link_url: linkUrl }]
      : { id, name: "Mon Commerce", city: "Montréal" }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    expect(host.querySelector("article")).toHaveTextContent("Menu du jour");
    expect(host.querySelector("article a")).toBeNull();
    expect(host).not.toHaveTextContent("Actualités du commerce indisponibles");
  });

  it("omits the merchant news section for a real listing without any published posts", async () => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const request = vi.fn(async (url: string, _options: RequestInit) => Response.json(url === postsPath(id)
      ? [] : { id, name: "Mon Commerce", city: "Montréal" }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    expect(request.mock.calls.map(([url]) => url)).toEqual([placePath(id), directoryPath(id), postsPath(id)]);
    expect(postsHeading()).toBeUndefined();
    expect(host).not.toHaveTextContent("Actualités du commerce indisponibles");
  });

  it.each([
    ["unavailable", () => Response.json({ error: "Détail interne du service" }, { status: 503 })],
    ["malformed", () => Response.json([{ id: firstPostId, title: "Entrée invalide", body: { text: "Pas du texte" } }])],
  ])("preserves the rest of the listing when the optional merchant news is %s", async (_reason, postResponse) => {
    const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === postsPath(id)
      ? postResponse()
      : Response.json({ id, name: "Mon Commerce", city: "Montréal" })));
    await showPlace(id);

    expect(host.querySelector("h1")).toHaveTextContent("Mon Commerce");
    expect(host.querySelector("[data-gallery-credentials=same-origin]")).not.toBeNull();
    expect(postsHeading()).toBeUndefined();
    expect(host).toHaveTextContent("Actualités du commerce indisponibles pour le moment.");
    expect(host).not.toHaveTextContent("Détail interne du service");
    expect(host).not.toHaveTextContent("Entrée invalide");
  });

  it("aborts merchant news for the prior listing and ignores its late response", async () => {
    const first = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const second = "e01de00e-6de9-5663-b09b-18284e356a83";
    let finishFirstPosts!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finishFirstPosts = resolve; });
    const request = vi.fn((url: string, _options: RequestInit) => {
      if (url === postsPath(first)) return pending;
      if (url === postsPath(second)) {
        return Promise.resolve(Response.json([{ id: secondPostId, title: "Actualité actuelle", body: "Validée." }]));
      }
      const id = url === placePath(first) ? first : second;
      return Promise.resolve(Response.json({ id, name: id === first ? "Ancien commerce" : "Commerce actuel", city: "Montréal" }));
    });
    vi.stubGlobal("fetch", request);
    await showPlace(first);
    const firstNews = request.mock.calls.find(([url]) => url === postsPath(first))?.[1].signal;
    expect(firstNews?.aborted).toBe(false);

    await showPlace(second);
    expect(firstNews?.aborted).toBe(true);
    expect(host.querySelector("h1")).toHaveTextContent("Commerce actuel");
    expect(host).toHaveTextContent("Actualité actuelle");

    await act(async () => finishFirstPosts(Response.json([
      { id: firstPostId, title: "Ancienne actualité", body: "Ne doit pas rester sur la page." },
    ])));
    expect(host).toHaveTextContent("Actualité actuelle");
    expect(host).not.toHaveTextContent("Ancienne actualité");
  });

  it.each([403, 404])("does not change viewer when the detail returns %i", async (status) => {
    const request = vi.fn(async () => Response.json({ error: "Fiche introuvable" }, { status }));
    vi.stubGlobal("fetch", request);
    await showPlace("1944a6d1-a00d-49b9-84b0-c480074e3f26");

    expect(request).toHaveBeenCalledTimes(1);
    expect(host.querySelector("h1")?.textContent).toBe(status === 404 ? "Commerce introuvable" : "Impossible de charger la fiche");
    expect(host.querySelector("[data-gallery-credentials]")).toBeNull();
  });
});
