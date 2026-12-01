import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BusinessInfoTab from "@/components/business/BusinessInfoTab";

let host: HTMLDivElement;
let root: Root;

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

async function show(latitude: number | null, longitude: number | null) {
  await act(async () => root.render(<BusinessInfoTab
    latitude={latitude}
    longitude={longitude}
    address="100, avenue de Recette"
    city="Montréal"
    region="QC"
    postalCode={null}
    hours={null}
    isOpen={false}
    website={null}
    phone={null}
    amenities={null}
  />));
}

it.each([
  ["absent", null, null],
  ["incomplet", 45.48, null],
  ["non fini", 45.48, Number.POSITIVE_INFINITY],
  ["hors limites", 91, -73.62],
  ["ancien point de repli de Montréal", 45.5017, -73.5673],
])("conserve l’adresse sans proposer un itinéraire vers un repère %s", async (_label, latitude, longitude) => {
  await show(latitude, longitude);

  expect(host).toHaveTextContent("100, avenue de Recette");
  expect(host).toHaveTextContent("Montréal");
  expect(host.querySelector('iframe[title="Carte"]')).toBeNull();
  expect(host.querySelector('a[href*="/maps/dir/"]')).toBeNull();
  expect(host).toHaveTextContent("Carte et itinéraire indisponibles pour ce commerce.");
});

it("conserve la carte et un lien d’itinéraire accessible pour un vrai repère", async () => {
  await show(45.48, -73.62);

  const map = host.querySelector<HTMLIFrameElement>('iframe[title="Carte"]');
  const directions = host.querySelector<HTMLAnchorElement>('a[href*="/maps/dir/"]');
  expect(new URL(map!.src).searchParams.get("q")).toBe("45.48,-73.62");
  expect(new URL(directions!.href).searchParams.get("destination")).toBe("45.48,-73.62");
  expect(directions).toHaveAccessibleName("Obtenir l'itinéraire");
  expect(host).not.toHaveTextContent("Carte et itinéraire indisponibles pour ce commerce.");
});
