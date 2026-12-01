import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BusinessMenuTab from "@/components/business/BusinessMenuTab";

const fake = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "test-key", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const business = "boutique-de-recette";
const other = "autre-boutique";
const item = {
  id: "article-de-recette", business_id: business, name: "Soupe de saison",
  description: null, price_cents: 1250, currency: "CAD", category: "Soupes",
  is_available: true, sort_order: 0, photo_url: null,
};
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.fetch.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function show(id = business) {
  await act(async () => root.render(<BusinessMenuTab businessId={id} />));
}

function onlyPublicGets(expected: string[]) {
  expect(fake.fetch.mock.calls.map(([input, { method }]) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe("/rest/v1/business_menu_items");
    expect(url.searchParams.get("is_available")).toBe("eq.true");
    expect(method).toBe("GET");
    return url.searchParams.get("business_id");
  })).toEqual(expected.map(id => "eq." + id));
}

it.each(["service indisponible", "réseau coupé", "réponse malformée"])(
  "n’annonce pas un menu vide si la lecture échoue (%s) et permet la relance",
  async (failure) => {
    if (failure === "service indisponible")
      fake.fetch.mockResolvedValueOnce(Response.json({ message: "Service temporairement indisponible" }, { status: 503 }));
    else if (failure === "réseau coupé")
      fake.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    else
      fake.fetch.mockResolvedValueOnce(Response.json(null));
    fake.fetch.mockResolvedValueOnce(Response.json([item]));

    await show();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger le menu."));
    expect(host).not.toHaveTextContent("Aucun menu publié");
    onlyPublicGets([business]);

    const retry = host.querySelector("button");
    expect(retry).toHaveTextContent("Réessayer");
    await act(async () => retry?.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(item.name));
    expect(host).toHaveTextContent("12,50");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    onlyPublicGets([business, business]);
  },
);

it("n’affiche un menu vide qu’après une lecture réussie sans articles visibles", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json([]));
  await show();
  await vi.waitFor(() => expect(host).toHaveTextContent("Aucun menu publié"));
  expect(host.querySelector('[role="alert"]')).toBeNull();
  onlyPublicGets([business]);
});

it("annule la lecture quand on change de fiche et garde le nouveau menu", async () => {
  let release!: (response: Response) => void;
  fake.fetch.mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }));
  fake.fetch.mockResolvedValueOnce(Response.json([{ ...item, name: "Tarte de saison", business_id: other }]));
  await show();
  await vi.waitFor(() => expect(fake.fetch).toHaveBeenCalledTimes(1));
  const signal = fake.fetch.mock.calls[0][1].signal;
  await show(other);
  await vi.waitFor(() => expect(host).toHaveTextContent("Tarte de saison"));
  await act(async () => release(Response.json([item])));
  expect(signal?.aborted).toBe(true);
  expect(host).not.toHaveTextContent(item.name);
  onlyPublicGets([business, other]);
});
