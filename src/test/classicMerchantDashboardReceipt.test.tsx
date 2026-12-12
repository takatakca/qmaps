import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantDashboard from "@/pages/MerchantDashboard";

const fake = vi.hoisted(() => ({ account: "", fetch: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fake.account }, loading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/hooks/useMerchantSubscription", () => ({ useMerchantSubscription: () => ({ isFree: true }) }));
vi.mock("@/lib/reviewsWithAuthors", () => ({ fetchReviewsWithAuthors: async () => [] }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false },
    global: { fetch: fake.fetch },
  }) };
});

const owner = "a4130000-0000-4000-8000-000000000001";
const business = {
  id: "a4130000-0000-4000-8000-000000000010",
  owner_user_id: owner,
  updated_at: "2026-12-11T04:00:00Z",
  name: "Café des Ormes",
  description: null,
  phone: null,
  price_level: null,
  address: "12 rue des Ormes",
  city: "Laval",
};
const draft = "Café des Ormes rénové";
const confirmed = { ...business, name: draft };
const verify = "Vérifier les informations enregistrées";
const fields = "id,owner_user_id,updated_at,name,description,phone,price_level";
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.account = owner;
  fake.fetch.mockReset();
  fake.toast.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const nameField = () => host.querySelector<HTMLInputElement>("input");
const button = (text: string) => [...host.querySelectorAll("button")].find(control => control.textContent?.trim() === text);
const save = () => button("Sauvegarder");
const feedback = () => host.querySelector('[role="alert"]');
const success = { title: "Sauvegardé!" };

async function open(name = business.name) {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={["/merchant?tab=edit"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <MerchantDashboard />
    </MemoryRouter>);
    await import("@/components/merchant/MerchantEditForm");
  });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2)); });
    expect(nameField()).toHaveValue(name);
  });
}

async function edit(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function editName(value = draft) {
  await edit(nameField()!, value);
}

async function click(text: string) {
  expect(button(text)).toBeEnabled();
  await act(async () => button(text)?.click());
}

function request(index: number) {
  const [raw, options] = fake.fetch.mock.calls[index];
  return {
    method: options.method,
    filters: Object.fromEntries(new URL(String(raw)).searchParams),
    headers: new Headers(options.headers),
    body: options.body ? JSON.parse(String(options.body)) : undefined,
    signal: options.signal as AbortSignal | undefined,
  };
}

const exactSelection = { id: `eq.${business.id}`, owner_user_id: `eq.${owner}`, select: fields };

it("garde le brouillon du tableau de bord si le PATCH 204 ne confirme aucune fiche", async () => {
  let finishRead!: (response: Response) => void;
  const delayedRead = new Promise<Response>(resolve => { finishRead = resolve; });
  fake.fetch.mockResolvedValueOnce(Response.json([business]))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockReturnValueOnce(delayedRead);

  await open();
  await editName(draft);
  await click("Sauvegarder");
  await act(async () => finishRead(Response.json([business])));

  expect({ announced: fake.toast.mock.calls, draft: nameField()?.value, requests: fake.fetch.mock.calls.length }).toEqual({
    announced: [],
    draft,
    requests: 2,
  });
  expect(request(1)).toMatchObject({
    method: "PATCH", filters: { ...exactSelection, name: `eq.${business.name}` }, body: { name: draft },
  });
  expect(request(1).headers.get("Prefer")).toContain("return=representation");
  expect(feedback()).toHaveTextContent("Votre saisie est conservée.");
  expect(button(verify)).toBeEnabled();
  expect(save()).toBeDisabled();
});

it.each([
  ["une autre fiche", { ...confirmed, id: owner }],
  ["un autre propriétaire", { ...confirmed, owner_user_id: business.id }],
  ["un ancien nom", business],
  ["un champ absent", { ...confirmed, phone: undefined }],
])("refuse un reçu qui représente %s", async (_case, receipt) => {
  fake.fetch.mockResolvedValueOnce(Response.json([business])).mockResolvedValueOnce(Response.json(receipt));
  await open();
  await editName();
  await click("Sauvegarder");
  expect(fake.toast).not.toHaveBeenCalled();
  expect(nameField()).toHaveValue(draft);
  expect(feedback()).toHaveTextContent("Votre saisie est conservée.");
  expect(button(verify)).toBeEnabled();
});

it("confirme les champs édités et conserve les autres valeurs nulles ou modifiées entre-temps", async () => {
  const receipt = { ...business, name: "Autre enseigne", phone: "555-0113" };
  fake.fetch.mockResolvedValueOnce(Response.json([business])).mockResolvedValueOnce(Response.json(receipt));
  await open();
  const phone = host.querySelector<HTMLInputElement>("#merchant-summary-phone")!;
  await edit(phone, receipt.phone);
  await click("Sauvegarder");
  expect(request(1)).toMatchObject({
    method: "PATCH", filters: { ...exactSelection, phone: "is.null" }, body: { phone: receipt.phone },
  });
  expect(fake.fetch).toHaveBeenCalledTimes(2);
  expect(fake.toast).toHaveBeenCalledExactlyOnceWith(success);
  expect(nameField()).toHaveValue(receipt.name);
  expect(save()).toBeDisabled();
  await click("Aperçu");
  await click("Modifier");
  expect(nameField()).toHaveValue(receipt.name);
  expect(host.querySelector("#merchant-summary-phone")).toHaveValue(receipt.phone);
});

it("confirme une réponse incertaine par un seul GET sans renvoyer le PATCH", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json([business]))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json([confirmed]));
  await open();
  await editName();
  await click("Sauvegarder");
  await click(verify);
  expect(request(2)).toMatchObject({ method: "GET", filters: exactSelection, body: undefined });
  expect(fake.fetch).toHaveBeenCalledTimes(3);
  expect(fake.toast).toHaveBeenCalledExactlyOnceWith(success);
  expect(nameField()).toHaveValue(draft);
  expect(save()).toBeDisabled();
});

it("utilise la révision confirmée lorsque l’ancien texte rallongerait l’URL", async () => {
  const legacy = { ...business, description: "À propos du café. ".repeat(220) };
  const description = "Café de quartier.";
  fake.fetch.mockResolvedValueOnce(Response.json([legacy]))
    .mockResolvedValueOnce(Response.json({ ...legacy, description }));
  await open();
  await edit(host.querySelector("textarea")!, description);
  await click("Sauvegarder");
  expect(request(1)).toMatchObject({
    method: "PATCH", filters: { ...exactSelection, updated_at: `eq.${legacy.updated_at}` }, body: { description },
  });
  expect(request(1).filters).not.toHaveProperty("description");
  expect(fake.toast).toHaveBeenCalledExactlyOnceWith(success);
});

it("garde un conflit dans le brouillon et attend une nouvelle sauvegarde explicite", async () => {
  const concurrent = { ...business, name: "Nouvelle enseigne concurrente", phone: "555-0140" };
  fake.fetch.mockResolvedValueOnce(Response.json([business]))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([concurrent]))
    .mockResolvedValueOnce(Response.json({ ...concurrent, name: draft }));
  await open();
  await editName();
  await click("Sauvegarder");
  await click(verify);
  expect(save()).toBeDisabled();
  expect(nameField()).toHaveValue(draft);
  expect(fake.toast).not.toHaveBeenCalled();
  await click(verify);
  expect(fake.fetch).toHaveBeenCalledTimes(4);
  expect(request(2)).toMatchObject({ method: "GET", filters: exactSelection });
  expect(request(3)).toMatchObject({ method: "GET", filters: exactSelection });
  expect(feedback()).toHaveTextContent("Les informations relues sont différentes.");
  expect(fake.toast).not.toHaveBeenCalled();
  expect(nameField()).toHaveValue(draft);
  expect(host.querySelector("#merchant-summary-phone")).toHaveValue(concurrent.phone);

  await click("Sauvegarder");
  expect(request(4)).toMatchObject({
    method: "PATCH", filters: { ...exactSelection, name: `eq.${concurrent.name}` }, body: { name: draft },
  });
  expect(fake.toast).toHaveBeenCalledExactlyOnceWith(success);
});

it("ignore un reçu retardé après un changement de compte", async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const second = { ...business, id: "a4130000-0000-4000-8000-000000000011",
    owner_user_id: "a4130000-0000-4000-8000-000000000002", name: "Commerce du deuxième compte" };
  fake.fetch.mockResolvedValueOnce(Response.json([business]))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(Response.json([second]));
  await open();
  await editName();
  await click("Sauvegarder");
  fake.account = second.owner_user_id;
  await open(second.name);
  await editName("Brouillon du deuxième compte");
  expect(request(1).signal?.aborted).toBe(true);
  await act(async () => finish(Response.json(confirmed)));
  expect(nameField()).toHaveValue("Brouillon du deuxième compte");
  expect(fake.toast).not.toHaveBeenCalled();
  expect(fake.fetch).toHaveBeenCalledTimes(3);
});
