import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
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
const municipalSource = "https://www.donneesquebec.ca/recherche/dataset/vmtl-etablissements-alimentaires";
const ccByLicense = "https://creativecommons.org/licenses/by/4.0/deed.fr";
const municipalImport = {
  source: "mtl_food", external_id: "013724", licence: "CC-BY-4.0", cohort: "mtl-2026-11-27-v1",
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function showPlace(id: string) {
  await act(async () => root.render(<MemoryRouter>
    <PublicOwnedListing id={id} legacyUnavailable={false} retryLegacy={vi.fn()} />
  </MemoryRouter>));
}

describe("public QMAPS detail", () => {
  it("keeps the example identifiable without putting Démo in its title", async () => {
    const id = "a9bf0001-0000-4000-8000-000000000002";
    const fetchPlace = vi.fn(async () => Response.json({ id, name: "QMAPS Démo — Café du quartier", city: "Montréal", claimable: true }));
    vi.stubGlobal("fetch", fetchPlace);
    await showPlace(id);

    expect(host.querySelector("h1")?.textContent).toBe("Café du quartier");
    expect(host.textContent).toContain("Fiche d’exemple");
    expect(host.querySelector('a[href*="onglet=avis"]')).toBeNull();
    expect(host.querySelector('a[href*="mode=revendication"]')).toBeNull();
    expect(document.title).not.toContain("Démo");
    expect(document.head.querySelector("meta[name='robots']")?.getAttribute("content")).toBe("noindex,follow");
    expect(fetchPlace).toHaveBeenCalledWith("/api/v1/browser/places/" + id, expect.objectContaining({ method: "GET" }));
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
    const request = vi.fn(async () => Response.json({ id, name: "Restaurant Pilote", city: "Montréal", claimable }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    const claim = host.querySelector('a[href*="mode=revendication"]');
    if (claimable === true) {
      expect(claim).toHaveAttribute("href", `/compte?fiche=${id}&mode=revendication`);
      expect(claim).toHaveTextContent("Demander la gestion de cette fiche");
      expect(host).toHaveTextContent("vérifier votre demande");
    } else expect(claim).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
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
    const request = vi.fn(async (_url: string, options: RequestInit) => options.credentials === "same-origin"
      ? Response.json({ error: "Session expirée" }, { status: 401 })
      : Response.json({ id, name: "Mon Commerce", city: "Montréal" }));
    vi.stubGlobal("fetch", request);
    await showPlace(id);

    expect(host.querySelector("h1")?.textContent).toBe("Mon Commerce");
    expect(request.mock.calls.map(([, options]) => options.credentials)).toEqual(["same-origin", "omit"]);
    expect(host.querySelector("[data-gallery-credentials=omit]")).not.toBeNull();
    expect(host.querySelector("[data-reviews-credentials=omit]")).not.toBeNull();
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
