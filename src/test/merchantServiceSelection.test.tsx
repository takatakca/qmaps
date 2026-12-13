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
    Select: ({ value, onValueChange, children, disabled }: {
      value?: string; onValueChange: (value: string) => void; children?: ReactNode; disabled?: boolean;
    }) => <select disabled={disabled} value={value ?? ""} onChange={(event) => onValueChange(event.target.value)}>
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
  { id: "area-a", business_id: A, city: A_TOWN, region: "QC", postal_code_prefix: null, radius_km: null },
  { id: "area-b", business_id: B, city: B_TOWN, region: "QC", postal_code_prefix: null, radius_km: null },
];
const initialCategories = [
  { id: "category-a", business_id: A, category_id: "painting" },
  { id: "category-b", business_id: B, category_id: "plumbing" },
];
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json" },
});
function deferred() {
  let release: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}
let areaReadsA: ReturnType<typeof deferred> | undefined;
let pendingAddA: ReturnType<typeof deferred> | undefined;
let forcedMutationResponse: Response | undefined;
let forceMissingOwner: boolean;
let pendingExactRead: ReturnType<typeof deferred> | undefined;
let writes: { method: string; listing: string | null; id: string | null; body?: Record<string, unknown> }[];
let areas: typeof initialAreas;
let categories: typeof initialCategories;
let reads: { table: string; listing: string; id?: string }[];
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  sessionStorage.clear();
  fixture.owner = { id: "local-service-owner" };
  saveMerchantBusinessId(fixture.owner.id, A);
  areaReadsA = pendingAddA = undefined;
  forcedMutationResponse = undefined;
  pendingExactRead = undefined;
  forceMissingOwner = false;
  writes = [];
  reads = [];
  areas = initialAreas.map(area => ({ ...area }));
  categories = initialCategories.map(category => ({ ...category }));
  fixture.toast.mockReset();
  fixture.fetch.mockReset().mockImplementation(async (raw: string, init: RequestInit) => {
    const url = new URL(raw);
    if (url.pathname === "/rest/v1/businesses") {
      expect(url.searchParams.get("owner_user_id")).toBe(`eq.${fixture.owner.id}`);
      const requested = url.searchParams.get("id");
      if (requested) {
        expect(url.searchParams.get("select")).toBe("id,owner_user_id");
        expect(requested).toMatch(/^eq\.local-shop-[ab]$/);
        reads.push({ table: "owned", listing: requested.slice(3) });
        return json(forceMissingOwner ? [] : [{ id: requested.slice(3), owner_user_id: fixture.owner.id }]);
      }
      return json([A, B].map((id, index) => ({ id, name: `Atelier ${index + 1}`, is_active: true })));
    }
    expect(["/rest/v1/merchant_service_areas", "/rest/v1/merchant_service_categories"]).toContain(url.pathname);
    const listing = url.searchParams.get("business_id")?.slice(3) ?? null;
    const id = url.searchParams.get("id")?.slice(3) ?? null;
    const isArea = url.pathname.endsWith("_areas");
    if (init.method === "GET") {
      reads.push({ table: isArea ? "areas" : "categories", listing, ...(id ? { id } : {}) });
      if (id) await pendingExactRead?.wait;
      else if (isArea && listing === A) await areaReadsA?.wait;
      return json((isArea ? areas : categories).filter(row => row.business_id === listing && (!id || row.id === id)));
    }
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    writes.push({ method: init.method ?? "", listing, id, body });
    if (forcedMutationResponse) return forcedMutationResponse;
    expect(new Headers(init.headers).get("prefer")).toContain("return=representation");
    if (init.method === "POST") {
      if (isArea) {
        if (body.business_id === A) await pendingAddA?.wait;
        areas.push(body);
      } else categories.push(body);
      return json([body], 201);
    }
    expect(init.method).toBe("DELETE");
    const row = (isArea ? areas : categories).find(row => row.id === id && row.business_id === listing);
    if (isArea) areas = areas.filter(candidate => candidate !== row);
    else categories = categories.filter(candidate => candidate !== row);
    return json(row ? [row] : []);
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
  expect(areas).toContainEqual({ ...writes[0].body });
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
  expect(writes[1]).toMatchObject({ method: "DELETE", id: writes[0].body.id, listing: B });
  await waitForUi(() => expect(zone("Saint-Lambert B")).toBeUndefined());
  expect(zone(B_TOWN)).toBeVisible();
  expect(areas).toContainEqual(initialAreas[0]);
});


it("conserve le brouillon de zone si le POST ne renvoie ni reçu ni zone écrite", async () => {
  forcedMutationResponse = new Response(null, { status: 204 });
  await open();
  await waitForUi(() => expect(zone(A_TOWN)).toBeVisible());
  await fillTown("Brouillon à conserver");
  await addZone();
  expect(writes).toHaveLength(1);
  expect(areas).toEqual(initialAreas);
  expect(town()).toHaveValue("Brouillon à conserver");
  expect(fixture.toast).not.toHaveBeenCalledWith({ title: "Zone ajoutée" });
});

it("signale que le retrait d’une zone reste incertain après une panne", async () => {
  forcedMutationResponse = new Response(JSON.stringify({ message: "Temporarily unavailable" }), { status: 503 });
  await open();
  await waitForUi(() => expect(zone(A_TOWN)).toBeVisible());
  await act(async () => { zone(A_TOWN).parentElement.querySelector("button").click(); });
  expect(writes).toEqual([{ method: "DELETE", id: "area-a", listing: A, body: undefined }]);
  expect(zone(A_TOWN)).toBeVisible();
  expect(container.querySelector('[role="alert"]')).toHaveTextContent("retrait");
});

const verifyServices = () => [...container.querySelectorAll("button")].find(button => button.textContent?.includes("Vérifier les services enregistrés"));

it("relit une création incertaine par propriétaire, fiche et UUID sans renvoyer la saisie", async () => {
  forcedMutationResponse = new Response(null, { status: 204 });
  await open();
  await waitForUi(() => expect(zone(A_TOWN)).toBeVisible());
  await fillTown("Saint-Lambert A");
  await addZone();
  expect(town()).toHaveValue("Saint-Lambert A");
  expect(verifyServices()).toBeEnabled();
  await addZone();
  expect(writes).toHaveLength(1);

  const row = writes[0].body as (typeof initialAreas)[number];
  areas.push({ ...row, city: "Autres valeurs" });
  await act(async () => { verifyServices().click(); });
  expect(reads.slice(-2)).toEqual([
    { table: "owned", listing: A },
    { table: "areas", listing: A, id: row.id },
  ]);
  expect(town()).toHaveValue("Saint-Lambert A");
  expect(verifyServices()).toBeEnabled();
  expect(fixture.toast).not.toHaveBeenCalled();

  areas = areas.filter(area => area.id !== row.id).concat(row);
  await act(async () => { verifyServices().click(); });
  await waitForUi(() => expect(zone("Saint-Lambert A")).toBeVisible());
  expect(town()).toHaveValue("");
  expect(fixture.toast).toHaveBeenCalledWith({ title: "Zone retrouvée dans vos services" });
  expect(writes).toHaveLength(1);
});

it("relit seulement le retrait exact et conserve la ligne si la propriété ne peut plus être confirmée", async () => {
  forcedMutationResponse = new Response(null, { status: 204 });
  await open();
  await waitForUi(() => expect(zone(A_TOWN)).toBeVisible());
  await act(async () => { zone(A_TOWN).parentElement.querySelector("button").click(); });
  expect(verifyServices()).toBeEnabled();
  forceMissingOwner = true;
  await act(async () => { verifyServices().click(); });
  expect(reads.at(-1)).toEqual({ table: "owned", listing: A });
  expect(zone(A_TOWN)).toBeVisible();
  expect(fixture.toast).not.toHaveBeenCalled();

  forceMissingOwner = false;
  areas = areas.filter(area => area.id !== "area-a");
  await act(async () => { verifyServices().click(); });
  await waitForUi(() => expect(zone(A_TOWN)).toBeUndefined());
  expect(reads).toContainEqual({ table: "areas", listing: A, id: "area-a" });
  expect(writes).toHaveLength(1);
  expect(fixture.toast).toHaveBeenCalledWith({ title: "Cette ligne ne figure plus dans vos services." });
});

it("confirme la catégorie exacte à l’ajout et au retrait pour la fiche active", async () => {
  await open();
  await waitForUi(() => expect(tag("Peinture")).toBeVisible());
  const select = container.querySelectorAll("select")[1];
  await act(async () => {
    select.value = "plumbing";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Ajouter la catégorie"]').click(); });
  await waitForUi(() => expect(tag("Plomberie")).toBeVisible());
  expect(writes[0]).toMatchObject({ method: "POST", body: { business_id: A, category_id: "plumbing" } });
  expect(fixture.toast).toHaveBeenCalledWith({ title: "Catégorie ajoutée" });
  await act(async () => { tag("Plomberie").querySelector("button").click(); });
  await waitForUi(() => expect(tag("Plomberie")).toBeUndefined());
  expect(writes[1]).toMatchObject({ method: "DELETE", id: writes[0].body.id, listing: A });
  expect(fixture.toast).toHaveBeenCalledWith({ title: "Catégorie retirée" });
});

it("ignore le résultat tardif d’une relecture après changement de compte et de fiche", async () => {
  forcedMutationResponse = new Response(null, { status: 204 });
  pendingExactRead = deferred();
  await open();
  await waitForUi(() => expect(zone(A_TOWN)).toBeVisible());
  await fillTown("Récit de A");
  await addZone();
  const row = writes[0].body as (typeof initialAreas)[number];
  await act(async () => { verifyServices().click(); });
  await waitForUi(() => expect(reads).toContainEqual({ table: "areas", listing: A, id: row.id }));
  const [, init] = fixture.fetch.mock.calls.at(-1) as [string, RequestInit];

  fixture.owner = { id: "local-other-owner" };
  saveMerchantBusinessId(fixture.owner.id, B);
  await open();
  await waitForUi(() => expect(zone(B_TOWN)).toBeVisible());
  await fillTown("Autre brouillon B");
  areas.push(row);
  expect(init.signal?.aborted).toBe(true);
  await act(async () => { pendingExactRead.release(); });
  expect(town()).toHaveValue("Autre brouillon B");
  expect(zone("Récit de A")).toBeUndefined();
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(writes).toHaveLength(1);
});

it("garde la catégorie choisie si le reçu diffère et débloque la saisie sur absence confirmée", async () => {
  await open();
  await waitForUi(() => expect(tag("Peinture")).toBeVisible());
  const select = container.querySelectorAll("select")[1];
  await act(async () => {
    select.value = "plumbing";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  fixture.fetch.mockImplementationOnce(async (_raw: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(init.method).toBe("POST");
    expect(body).toMatchObject({ business_id: A, category_id: "plumbing" });
    return json([{ ...body, category_id: "painting" }], 201);
  });
  const add = container.querySelector<HTMLButtonElement>('button[aria-label="Ajouter la catégorie"]');
  await act(async () => { add.click(); });
  expect(add).toBeDisabled();
  expect(select).toHaveValue("plumbing");
  expect(fixture.toast).not.toHaveBeenCalled();

  await act(async () => { verifyServices().click(); });
  expect(reads).toContainEqual({ table: "owned", listing: A });
  expect(reads).toEqual(expect.arrayContaining([expect.objectContaining({
    table: "categories", listing: A, id: expect.any(String),
  })]));
  expect(select).toHaveValue("plumbing");
  expect(add).toBeEnabled();
  expect(fixture.toast).not.toHaveBeenCalled();
  expect((fixture.fetch.mock.calls as [string, RequestInit][]).filter(([, init]) => init.method === "POST")).toHaveLength(1);
});
