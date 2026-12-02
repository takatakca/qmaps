import { act, Children, isValidElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantServiceSetup from "@/pages/MerchantServiceSetup";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), owner: { id: "local-service-owner" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.owner }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock("@/hooks/useProjectCategories", () => ({
  useProjectCategories: () => ({ categories: [
    { id: "painting", name: "Peinture" }, { id: "plumbing", name: "Plomberie" },
  ] }),
}));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "test-key", {
    auth: { persistSession: false }, global: { fetch: fixture.fetch },
  }) };
});
vi.mock("@/components/ui/select", () => {
  const SelectContent = ({ children }: { children?: ReactNode }) => children;
  return {
    Select: ({ value, onValueChange, children }: {
      value?: string; onValueChange: (value: string) => void; children?: ReactNode;
    }) => <select value={value ?? ""} onChange={(event) => onValueChange(event.target.value)}>
      <option value="" disabled />
      {Children.toArray(children).filter(child => isValidElement(child) && child.type === SelectContent)}
    </select>,
    SelectContent,
    SelectItem: ({ value, children }: { value: string; children?: ReactNode }) =>
      <option value={value}>{children}</option>,
    SelectTrigger: () => null,
    SelectValue: () => null,
  };
});

const A = "local-shop-a", B = "local-shop-b";
const A_TOWN = "Longueuil recette", B_TOWN = "Laval recette";
const initialAreas = [
  { id: "area-a", business_id: A, city: A_TOWN, region: "QC" },
  { id: "area-b", business_id: B, city: B_TOWN, region: "QC" },
];
const categories = [
  { id: "category-a", business_id: A, category_id: "painting" },
  { id: "category-b", business_id: B, category_id: "plumbing" },
];
const json = (data: unknown) => new Response(JSON.stringify(data), {
  headers: { "content-type": "application/json" },
});
function deferred() {
  let release: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}
let areaReadsA: ReturnType<typeof deferred> | undefined;
let pendingAddA: ReturnType<typeof deferred> | undefined;
let writes: { method: string; listing: string | null; id: string | null; body?: Record<string, unknown> }[];
let areas: typeof initialAreas;
let reads: { table: string; listing: string }[];
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  sessionStorage.clear();
  saveMerchantBusinessId(fixture.owner.id, A);
  areaReadsA = pendingAddA = undefined;
  writes = [];
  reads = [];
  areas = initialAreas.map(area => ({ ...area }));
  fixture.toast.mockReset();
  fixture.fetch.mockReset().mockImplementation(async (raw: string, init: RequestInit) => {
    const url = new URL(raw);
    if (url.pathname === "/rest/v1/businesses") {
      expect(url.searchParams.get("owner_user_id")).toBe(`eq.${fixture.owner.id}`);
      return json([A, B].map((id, index) => ({ id, name: `Atelier ${index + 1}`, is_active: true })));
    }
    expect(["/rest/v1/merchant_service_areas", "/rest/v1/merchant_service_categories"]).toContain(url.pathname);
    const listing = url.searchParams.get("business_id")?.slice(3) ?? null;
    const id = url.searchParams.get("id")?.slice(3) ?? null;
    const isArea = url.pathname.endsWith("_areas");
    if (init.method === "GET") {
      reads.push({ table: isArea ? "areas" : "categories", listing });
      if (isArea && listing === A) await areaReadsA?.wait;
      return json((isArea ? areas : categories).filter(row => row.business_id === listing));
    }
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    writes.push({ method: init.method ?? "", listing, id, body });
    if (init.method === "POST" && isArea) {
      if (body.business_id === A) await pendingAddA?.wait;
      areas.push({ id: "area-created", business_id: body.business_id, city: body.city, region: body.region });
    } else if (init.method === "DELETE" && isArea) {
      areas = areas.filter(row => row.id !== id || row.business_id !== listing);
    }
    return new Response(null, { status: 204 });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <QueryClientProvider client={client}><MerchantServiceSetup /></QueryClientProvider>
    </MemoryRouter>));
}
async function waitForUi(callback: () => void) {
  for (let i = 0; i < 20; i++) {
    try {
      callback();
      return;
    } catch {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    }
  }
  callback();
}
function chooser() {
  return container.querySelector("select");
}
async function switchTo(listing: string) {
  const select = chooser();
  await act(async () => {
    select.value = listing;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const town = () => container.querySelector<HTMLInputElement>('input[placeholder="Ville"]');
async function fillTown(value: string) {
  const input = town();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function addZone() {
  const button = [...container.querySelectorAll("button")].find(item => item.textContent?.trim() === "Ajouter une zone");
  await act(async () => button.click());
}
const textRow = (search: string, tag: string) =>
  [...container.querySelectorAll<HTMLElement>(tag)].find(item => item.textContent === search);
const zone = (city: string) => textRow(city + " · QC", "span");
const tag = (category: string) => textRow(category, "div.inline-flex");

it("ne remplace pas les zones et catégories de la fiche B par la lecture tardive de la fiche A", async () => {
  areaReadsA = deferred();
  await open();
  await waitForUi(() => expect(reads).toContainEqual({ table: "areas", listing: A }));
  expect(chooser()).toHaveValue(A);
  await switchTo(B);
  await waitForUi(() => expect(zone(B_TOWN)).toBeVisible());
  expect(tag("Plomberie")).toBeVisible();
  await act(async () => { areaReadsA.release(); });
  expect(chooser()).toHaveValue(B);
  expect(zone(B_TOWN)).toBeVisible();
  expect(zone(A_TOWN)).toBeUndefined();
  expect(tag("Plomberie")).toBeVisible();
  expect(tag("Peinture")).toBeUndefined();
  expect(writes).toEqual([]);
});

it("une création confirmée pour A ne vide pas le brouillon ni ne remplace les réglages de B", async () => {
  pendingAddA = deferred();
  await open();
  await waitForUi(() => expect(zone(A_TOWN)).toBeVisible());
  await fillTown("Montréal A");
  await addZone();
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toMatchObject({ city: "Montréal A", business_id: A });
  await switchTo(B);
  await waitForUi(() => expect(zone(B_TOWN)).toBeVisible());
  await fillTown("Brouillon B");
  await act(async () => { pendingAddA.release(); });
  expect(town()).toHaveValue("Brouillon B");
  expect(zone(B_TOWN)).toBeVisible();
  expect(zone("Montréal A")).toBeUndefined();
  expect(areas).toContainEqual({ id: "area-created", business_id: A, city: "Montréal A", region: "QC" });
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(writes).toHaveLength(1);
});

it("ajoute une zone à la fiche sélectionnée et borne son retrait à la même fiche", async () => {
  await open();
  await waitForUi(() => expect(zone(A_TOWN)).toBeVisible());
  await switchTo(B);
  await waitForUi(() => expect(zone(B_TOWN)).toBeVisible());
  await fillTown("Saint-Lambert B");
  await addZone();
  await waitForUi(() => expect(zone("Saint-Lambert B")).toBeVisible());
  expect(writes[0]).toMatchObject({ method: "POST", body: { business_id: B, city: "Saint-Lambert B" } });
  expect(fixture.toast).toHaveBeenCalledWith({ title: "Zone ajoutée" });
  await act(async () => { zone("Saint-Lambert B").parentElement.querySelector("button").click(); });
  expect(writes[1]).toMatchObject({ method: "DELETE", id: "area-created", listing: B });
  await waitForUi(() => expect(zone("Saint-Lambert B")).toBeUndefined());
  expect(zone(B_TOWN)).toBeVisible();
  expect(areas).toContainEqual(initialAreas[0]);
});
