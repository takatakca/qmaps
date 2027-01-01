import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceAmenities from "@/components/account/OwnedPlaceAmenities";
import OwnedPlaceAttributes from "@/components/account/OwnedPlaceAttributes";
import OwnedPlaceCategories from "@/components/account/OwnedPlaceCategories";
import OwnedPlaceHistory from "@/components/account/OwnedPlaceHistory";
import OwnedPlaceHours from "@/components/account/OwnedPlaceHours";
import OwnedPlaceSpecialHours from "@/components/account/OwnedPlaceSpecialHours";
import { summarizeWeeklyHours } from "@/lib/businessHours";

const place = "a5000000-0000-4000-8000-000000000001";
const viewer = "b5000000-0000-4000-8000-000000000002";
const category = { id: "c0000000-0000-4000-8000-00000000000a", slug: "cafes", name: "Cafés" };
const empty = { boolean: {}, single: {}, multi: {} };
const accessible = { ...empty, boolean: { "Wheelchair Accessible": true } };
const closed = { closed: true, blocks: [] };
function weekly(open: string) {
  const hours_json = {
    monday: { closed: false, blocks: [{ open, close: "17:00" }] },
    tuesday: closed, wednesday: closed, thursday: closed, friday: closed, saturday: closed, sunday: closed,
  };
  return { hours_json, hours: summarizeWeeklyHours(hours_json) };
}
const special = (note: string) => ({ special_hours: { "2027-12-25": { ...closed, note } } });
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
const button = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(text))!;
function input(selector: string, value: string) {
  const field = host.querySelector(selector)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

const sections = [
  {
    section: "hours", Editor: OwnedPlaceHours, code: "hours_update_not_attempted",
    initial: weekly("09:00"), saved: weekly("08:00"), success: "Heures enregistrées.",
    edit: () => input("#h-monday-0-o", "08:00"),
  },
  {
    section: "special-hours", Editor: OwnedPlaceSpecialHours, code: "special_hours_update_not_attempted",
    initial: special("Fermé"), saved: special("Jour férié"), success: "Heures spéciales enregistrées.",
    edit: () => input('input[placeholder="Ex. : jour férié"]', "Jour férié"),
  },
  {
    section: "history", Editor: OwnedPlaceHistory, code: "history_update_not_attempted",
    initial: { founding_year: 1980, business_history: null }, saved: { founding_year: 1981, business_history: null },
    success: "Historique enregistré.", edit: () => input('input[type="number"]', "1981"),
  },
  {
    section: "categories", Editor: OwnedPlaceCategories, code: "categories_update_not_attempted",
    initial: { category_ids: [], catalogue: [category] }, saved: { category_ids: [category.id], catalogue: [category] },
    success: "Catégories enregistrées.", edit: () => button("Cafés").click(),
  },
  {
    section: "amenities", Editor: OwnedPlaceAmenities, code: "amenities_update_not_attempted",
    initial: { attributes: empty, expected: empty }, saved: { attributes: accessible, expected: accessible },
    success: "Commodités enregistrées.",
    edit: () => host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Wheelchair Accessible"]')!.click(),
  },
  {
    section: "attributes", Editor: OwnedPlaceAttributes, code: "attributes_update_not_attempted",
    initial: { payment_methods: [], languages: [], accessibility: [] },
    saved: { payment_methods: [], languages: ["Français"], accessibility: [] },
    success: "Attributs enregistrés.", edit: () => button("Français").click(),
  },
];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient();
  notifyManager.setNotifyFunction(callback => act(callback));
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

describe.each(sections)("Enregistrement de $section", ({ section, Editor, initial, saved, success, edit, code }) => {
  async function submit(status: number, responseCode?: string) {
    const calls: RequestInit[] = [];
    vi.stubGlobal("fetch", async (url: string, request: RequestInit) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: viewer });
      expect(url).toBe(`/api/v1/browser/places/${place}/${section}?account=${viewer}`);
      calls.push(request);
      if (calls.length === 2) return Response.json({ error: "Indisponible", code: responseCode }, { status });
      return Response.json({ id: place, ...(calls.length === 1 ? initial : saved) });
    });
    await act(async () => root.render(<QueryClientProvider client={client}>
      <Editor place={place} viewer={viewer} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(button("Enregistrer")).toBeDefined());
    await act(async () => edit());
    expect(button("Enregistrer")).toBeEnabled();
    await act(async () => button("Enregistrer").click());
    return calls;
  }

  it("garde le brouillon sans relecture et attend une nouvelle confirmation après un refus explicite", async () => {
    const calls = await submit(503, code);
    expect(calls.map(r => r.method)).toEqual(["GET", "PUT"]);
    expect(host).toHaveTextContent("Enregistrement indisponible. Votre brouillon est conservé.");
    expect(button("Enregistrer")).toBeEnabled();
    await act(async () => button("Enregistrer").click());
    expect(calls.map(r => r.method)).toEqual(["GET", "PUT", "PUT"]);
    expect(calls[2].body).toEqual(calls[1].body);
    expect(host).toHaveTextContent(success);
  });

  it.each([
    [503, undefined], [503, section === "hours" ? "special_hours_update_not_attempted" : "hours_update_not_attempted"], [500, code],
  ] as const)("relit la fiche si la réponse %s %s reste incertaine", async (status, responseCode) => {
    const calls = await submit(status, responseCode);
    expect(calls.map(r => r.method)).toEqual(["GET", "PUT", "GET"]);
    expect(host).toHaveTextContent(success);
  });
});
