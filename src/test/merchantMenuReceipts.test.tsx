import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantMenu from "@/pages/MerchantMenu";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), owner: { id: "local-menu-owner" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "test-key", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const originalItem = {
  id: "local-menu-item", business_id: "selected-shop", name: "Article d’origine",
  description: null, price_cents: 1250, currency: "CAD", category: "Plat",
  is_available: true, sort_order: 0, photo_url: null,
};
let items: typeof originalItem[];
let writes: { method: string; url: URL; returned: boolean; priceCents?: number | null }[];
let applyWrite: boolean;
let loseWriteReceipt: boolean;
let businessesUnavailable: boolean;
let itemsUnavailable: boolean;
let uploadPending: Promise<Response> | undefined;
let writePending: Promise<void> | undefined;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", vi.fn(() => true));
  fake.toast.mockReset();
  items = [{ ...originalItem }];
  writes = [];
  applyWrite = false;
  loseWriteReceipt = false;
  businessesUnavailable = false;
  itemsUnavailable = false;
  uploadPending = undefined;
  writePending = undefined;
  saveMerchantBusinessId(fake.owner.id, "selected-shop");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (raw: string, options: RequestInit) => {
    const url = new URL(raw);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
      status, headers: { "content-type": "application/json" },
    });
    if (url.pathname.startsWith("/storage/v1/object/photos/businesses/selected-shop/menu/")) {
      expect(options.method).toBe("POST");
      return uploadPending ?? json({ Key: "photos/menu-photo.png" });
    }
    if (url.pathname === "/rest/v1/businesses") {
      expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
      if (businessesUnavailable) return json({ message: "Service indisponible" }, 503);
      return json([
        { id: "first-shop", owner_user_id: fake.owner.id },
        { id: "selected-shop", owner_user_id: fake.owner.id },
      ]);
    }
    expect(url.pathname).toBe("/rest/v1/business_menu_items");
    const businessFilter = url.searchParams.get("business_id");
    if (options.method === "GET") {
      if (itemsUnavailable) return json({ message: "Service indisponible" }, 503);
      return json(items.filter(item => "eq." + item.business_id === businessFilter));
    }
    const method = options.method ?? "";
    const returned = new Headers(options.headers).get("prefer")?.includes("return=representation") ?? false;
    const fields = options.body ? JSON.parse(String(options.body)) : {};
    writes.push({ method, url, returned, priceCents: fields.price_cents });
    if (writePending) await writePending;
    if (!applyWrite) {
      return returned
        ? json({ code: "PGRST116", message: "No matching item", details: "The result contains 0 rows" }, 406)
        : new Response(null, { status: 204 });
    }
    const id = url.searchParams.get("id")?.slice(3);
    const target = items.find(item => item.id === id);
    let written: typeof originalItem | undefined;
    if (method === "PATCH" && target) {
      Object.assign(target, fields);
      written = target;
    } else if (method === "DELETE" && target) {
      items = items.filter(item => item.id !== id);
      written = target;
    } else if (method === "POST") {
      written = { ...originalItem, ...fields, id: "new-item" };
      items.push(written);
    }
    if (!returned || loseWriteReceipt) return new Response(null, { status: 204 });
    if (!written) return json({ code: "PGRST116", details: "The result contains 0 rows" }, 406);
    return json({ id: written.id, business_id: written.business_id }, method === "POST" ? 201 : 200);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><MerchantMenu /></MemoryRouter>,
  ));
}
const button = (label: string) => [...document.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
async function click(label: string) {
  const target = button(label);
  expect(target).toBeDefined();
  await act(async () => target?.click());
}

function requestsSince(start: number) {
  return fake.fetch.mock.calls.slice(start).map(([request, options]) => {
    const url = new URL(String(request));
    return [options.method, url.pathname, url.searchParams.get("owner_user_id") ?? url.searchParams.get("business_id")];
  });
}

it("ne confond pas une panne du catalogue avec l’absence de commerces", async () => {
  businessesUnavailable = true;
  await open();
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger vos commerces.");
  expect(host).not.toHaveTextContent("Aucune entreprise trouvée.");
  expect(requestsSince(0)).toEqual([
    ["GET", "/rest/v1/businesses", "eq." + fake.owner.id],
  ]);

  businessesUnavailable = false;
  await click("Réessayer");
  expect(host).toHaveTextContent("Article d’origine");
  expect(requestsSince(1)).toEqual([
    ["GET", "/rest/v1/businesses", "eq." + fake.owner.id],
    ["GET", "/rest/v1/business_menu_items", "eq.selected-shop"],
  ]);
  expect(writes).toHaveLength(0);
});

it("ne propose pas d’ajouter un article sur un menu illisible et relit seulement ce menu", async () => {
  itemsUnavailable = true;
  await open();
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger le menu.");
  expect(host).not.toHaveTextContent("Aucun article au menu.");
  expect(button("Ajouter")?.disabled ?? true).toBe(true);
  expect(button("Ajouter un premier article")?.disabled ?? true).toBe(true);

  const beforeRetry = fake.fetch.mock.calls.length;
  itemsUnavailable = false;
  await click("Réessayer");
  expect(host).toHaveTextContent("Article d’origine");
  expect(requestsSince(beforeRetry)).toEqual([
    ["GET", "/rest/v1/business_menu_items", "eq.selected-shop"],
  ]);
  expect(writes).toHaveLength(0);
});

it("affiche un menu vide seulement lorsque la lecture confirme zéro article", async () => {
  items = [];
  await open();
  expect(host).toHaveTextContent("Aucun article au menu.");
  expect(button("Ajouter un premier article")).toBeEnabled();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(writes).toHaveLength(0);
});

it("distingue le changement confirmé de la relecture du menu en échec", async () => {
  applyWrite = true;
  await open();
  itemsUnavailable = true;
  await click("Visible");
  expect(writes[0]).toMatchObject({ method: "PATCH", returned: true });
  expect(items[0].is_available).toBe(false);
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger le menu.");
  expect(host).toHaveTextContent("Article d’origine");
  expect(host).not.toHaveTextContent("Aucun article au menu.");
  expect(button("Modifier")?.disabled ?? true).toBe(true);
  expect(button("Supprimer")?.disabled ?? true).toBe(true);
  await click("Modifier");
  expect(nameField()).toBeNull();

  const beforeRetry = fake.fetch.mock.calls.length;
  itemsUnavailable = false;
  await click("Réessayer");
  expect(button("Masqué")).toBeEnabled();
  expect(requestsSince(beforeRetry)).toEqual([
    ["GET", "/rest/v1/business_menu_items", "eq.selected-shop"],
  ]);
  expect(writes).toHaveLength(1);
  await click("Modifier");
  expect(document.querySelector('[role="dialog"] [role="switch"]')).toHaveAttribute("aria-checked", "false");
});

const nameField = () => document.querySelector<HTMLInputElement>('[role="dialog"] input');
async function enterName(name: string) {
  const target = nameField();
  expect(target).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(target, name);
    target?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pauseMenuWrite() {
  let finish!: () => void;
  writePending = new Promise(resolve => { finish = resolve; });
  return () => act(async () => {
    writePending = undefined;
    finish();
  });
}

it("ne republie pas un article lorsqu’on tente de le modifier pendant son masquage", async () => {
  applyWrite = true;
  await open();
  const finish = pauseMenuWrite();
  await click("Visible");
  expect(writes).toHaveLength(1);
  await click("Modifier");
  const editingTooEarly = Boolean(nameField());
  await finish();
  expect(items[0].is_available).toBe(false);
  if (!editingTooEarly) await click("Modifier");
  await enterName("Article renommé sans le republier");
  await click("Sauvegarder");

  expect(items[0]).toMatchObject({ name: "Article renommé sans le republier", is_available: false });
  expect(editingTooEarly).toBe(false);
  expect(button("Masqué")).toBeEnabled();
  expect(writes.map(write => write.method)).toEqual(["PATCH", "PATCH"]);
});

it("bloque une deuxième suppression jusqu’à la confirmation et à la relecture", async () => {
  applyWrite = true;
  await open();
  const finish = pauseMenuWrite();
  await click("Supprimer");
  await click("Supprimer");
  await finish();
  expect(writes.map(write => write.method)).toEqual(["DELETE"]);
  expect(fake.toast).toHaveBeenCalledExactlyOnceWith({ title: "Article supprimé" });
  expect(host).not.toHaveTextContent("Article d’origine");
});

it("garde le menu en lecture seule quand un masquage est appliqué mais que son reçu et la relecture échouent", async () => {
  applyWrite = true;
  loseWriteReceipt = true;
  await open();
  itemsUnavailable = true;
  const beforeWrite = fake.fetch.mock.calls.length;
  await click("Visible");
  expect(items[0].is_available).toBe(false);
  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Visibilité non confirmée" }));
  expect(requestsSince(beforeWrite)).toEqual([
    ["PATCH", "/rest/v1/business_menu_items", "eq.selected-shop"],
    ["GET", "/rest/v1/business_menu_items", "eq.selected-shop"],
  ]);
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger le menu.");
  expect(button("Modifier")).toBeDisabled();
  await click("Modifier");
  expect(nameField()).toBeNull();

  const beforeRetry = fake.fetch.mock.calls.length;
  itemsUnavailable = false;
  await click("Réessayer");
  expect(requestsSince(beforeRetry)).toEqual([["GET", "/rest/v1/business_menu_items", "eq.selected-shop"]]);
  expect(writes).toHaveLength(1);
  expect(button("Masqué")).toBeEnabled();
});

it("keeps the menu draft when a stale edit affects no row", async () => {
  await open();
  await click("Modifier");
  await enterName("Saisie non encore enregistrée");
  await click("Sauvegarder");

  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Enregistrement non confirmé" }));
  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Article mis à jour" }));
  expect(nameField()).toHaveValue("Saisie non encore enregistrée");
  expect(writes[0].returned).toBe(true);
  expect(writes[0].url.searchParams.get("business_id")).toBe("eq.selected-shop");
});

it("permet de reprendre une relecture échouée sans quitter le brouillon ni renvoyer sa sauvegarde", async () => {
  await open();
  await click("Modifier");
  await enterName("Brouillon conservé pendant la reprise");
  itemsUnavailable = true;
  const beforeWrite = fake.fetch.mock.calls.length;
  await click("Sauvegarder");
  expect(nameField()).toHaveValue("Brouillon conservé pendant la reprise");
  expect(button("Sauvegarder")).toBeDisabled();
  expect(document.querySelector('[role="dialog"] [role="alert"]')).toHaveTextContent("Votre saisie est conservée.");

  itemsUnavailable = false;
  await click("Relire le menu");
  expect(nameField()).toHaveValue("Brouillon conservé pendant la reprise");
  expect(button("Sauvegarder")).toBeEnabled();
  expect(requestsSince(beforeWrite)).toEqual([
    ["PATCH", "/rest/v1/business_menu_items", "eq.selected-shop"],
    ["GET", "/rest/v1/business_menu_items", "eq.selected-shop"],
    ["GET", "/rest/v1/business_menu_items", "eq.selected-shop"],
  ]);
  expect(writes).toHaveLength(1);
});

it.each([
  ["Supprimer", "DELETE", "Suppression non confirmée"],
  ["Visible", "PATCH", "Visibilité non confirmée"],
])("rejects a zero-row %s without reporting success or changing visible items", async (label, method, message) => {
  await open();
  await click(label);

  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: message }));
  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Article supprimé" }));
  expect(host).toHaveTextContent("Article d’origine");
  expect(button("Visible")).toBeDefined();
  expect(writes[0]).toMatchObject({ method, returned: true });
  expect(writes[0].url.searchParams.get("business_id")).toBe("eq.selected-shop");
  expect(writes[0].url.searchParams.get("id")).toBe("eq.local-menu-item");
});

it("still adds and edits the item for the selected shop on confirmed receipts", async () => {
  applyWrite = true;
  await open();
  await click("Ajouter");
  await enterName("Nouvel article confirmé");
  await click("Sauvegarder");

  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Article ajouté" }));
  expect(host).toHaveTextContent("Nouvel article confirmé");
  expect(writes[0]).toMatchObject({ method: "POST", returned: true });

  await click("Modifier");
  await enterName("Article corrigé");
  await click("Sauvegarder");
  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Article mis à jour" }));
  expect(host).toHaveTextContent("Article corrigé");
  expect(writes[1]).toMatchObject({ method: "PATCH", returned: true });
  expect(writes[1].url.searchParams.get("business_id")).toBe("eq.selected-shop");
});

it("refreshes public availability and deletion only after the matching item receipt", async () => {
  applyWrite = true;
  await open();
  await click("Visible");

  expect(button("Masqué")).toBeDefined();
  expect(items[0].is_available).toBe(false);
  expect(writes[0]).toMatchObject({ method: "PATCH", returned: true });
  expect(writes[0].url.searchParams.get("business_id")).toBe("eq.selected-shop");

  await click("Supprimer");
  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Article supprimé" }));
  expect(host).not.toHaveTextContent("Article d’origine");
  expect(writes[1]).toMatchObject({ method: "DELETE", returned: true });
  expect(items).toHaveLength(0);
});


const priceField = () => document.querySelector<HTMLInputElement>('[role="dialog"] input[inputmode="decimal"]');
async function enterPrice(price: string) {
  const target = priceField();
  expect(target).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(target, price);
    target?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it.each([
  ["12,50", 1250],
  ["0", 0],
  ["", null],
])("writes the exact CAD price for %s without conflating free and unpriced items", async (text, cents) => {
  applyWrite = true;
  await open();
  await click("Modifier");
  await enterPrice(text);
  await click("Sauvegarder");

  expect(writes[0]).toMatchObject({ method: "PATCH", priceCents: cents, returned: true });
  expect(items[0].price_cents).toBe(cents);
  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Article mis à jour" }));
});

it.each(["1.005", "1e2", "21474836,48"])("rejects the invalid CAD price %s before a write and retains the draft", async text => {
  applyWrite = true;
  await open();
  await click("Modifier");
  await enterPrice(text);
  await click("Sauvegarder");

  expect(writes).toHaveLength(0);
  expect(priceField()).toHaveValue(text);
  expect(priceField()).toHaveAttribute("aria-invalid", "true");
  expect(document.querySelector("[role=alert]")).toHaveTextContent("au plus deux décimales");
});

async function startDelayedUpload() {
  let finishUpload!: (response: Response) => void;
  uploadPending = new Promise(resolve => { finishUpload = resolve; });
  const field = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="file"]')!;
  const file = new File(["recette"], "illustration.png", { type: "image/png" });
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
  await act(async () => field.dispatchEvent(new Event("change", { bubbles: true })));
  expect(button("Téléverser")).toBeDisabled();
  return async () => act(async () => finishUpload(Response.json({ Key: "photos/menu-photo.png" })));
}

it("keeps the latest name and price when the menu image upload finishes", async () => {
  await open();
  await click("Modifier");
  const finish = await startDelayedUpload();
  const couldSavePrematurely = !button("Sauvegarder")?.disabled;
  await enterName("Article modifié pendant le téléversement");
  await enterPrice("23,50");
  await finish();

  expect(nameField()).toHaveValue("Article modifié pendant le téléversement");
  expect(priceField()).toHaveValue("23,50");
  const url = document.querySelector<HTMLInputElement>('[placeholder*="collez une URL"]')?.value;
  expect(url).toMatch(/^https:\/\/test\.invalid\/storage\/v1\/object\/public\/photos\/businesses\/selected-shop\/menu\//);
  expect(couldSavePrematurely).toBe(false);
  expect(button("Sauvegarder")).toBeEnabled();
  expect(writes).toHaveLength(0);
});

it("does not revive a cancelled article or place its photo in the next draft", async () => {
  await open();
  await click("Modifier");
  const finish = await startDelayedUpload();
  await click("Annuler");
  await click("Ajouter");
  await enterName("Prochain article");
  await finish();

  expect(document.querySelector('[role="dialog"]')).toHaveTextContent("Nouvel article");
  expect(nameField()).toHaveValue("Prochain article");
  expect(document.querySelector('[placeholder*="collez une URL"]')).toHaveValue("");
  expect(writes).toHaveLength(0);
});
