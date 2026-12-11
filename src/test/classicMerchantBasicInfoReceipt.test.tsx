import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EditBasicInfoModal from "@/components/merchant/info/EditBasicInfoModal";
import type { Tables } from "@/integrations/supabase/types";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), saved: vi.fn(), closed: vi.fn(), account: "" }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fake.account }, loading: false }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false },
    global: { fetch: fake.fetch },
  }) };
});

const owner = "a3860000-0000-4000-8000-000000000001";
const other = "a3860000-0000-4000-8000-000000000002";
const revision = "2026-12-11T04:00:00Z";
const later = "2026-12-11T04:00:01Z";
const initialization = {
  id: "a3860000-0000-4000-8000-000000000010",
  owner_user_id: owner,
  updated_at: revision,
  name: "Café des Ormes",
  phone: "555-0100",
  website: "https://ancien.example/",
};
const business = initialization as Tables<"businesses">;
const updated = { name: "Nouveau café", phone: null, website: "https://nouveau.example/" };
const stored = { ...initialization, ...updated, updated_at: later };
const fields = "id,owner_user_id,updated_at,name,phone,website";
const patch = { method: "PATCH", id: "eq." + business.id, account: "eq." + owner, version: "eq." + revision, fields };
const read = { ...patch, method: "GET", version: null };
const reread = "Vérifier les informations enregistrées";
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.account = owner;
  fake.fetch.mockReset();
  fake.toast.mockClear();
  fake.saved.mockClear();
  fake.closed.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <EditBasicInfoModal open business={business} onSaved={fake.saved} onClose={fake.closed} />
  </MemoryRouter>));
}
const dialog = () => document.querySelector('[role="dialog"]');
const inputs = () => [...(dialog()?.querySelectorAll<HTMLInputElement>("input") ?? [])];
const button = (text: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === text);
const alert = () => dialog()?.querySelector('[role="alert"]');
async function click(text: string) {
  expect(button(text)).toBeEnabled();
  await act(async () => button(text)?.click());
}
async function enter(index: number, value: string) {
  await act(async () => {
    const input = inputs()[index];
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function edit() {
  await enter(0, " Nouveau café ");
  await enter(1, "");
  await enter(2, "nouveau.example");
}
const calls = () => fake.fetch.mock.calls.map(([raw, options]) => {
  const p = new URL(String(raw)).searchParams;
  return { method: options.method, id: p.get("id"), account: p.get("owner_user_id"), version: p.get("updated_at"), fields: p.get("select") };
});

it.each([
  ["identifiant seul", () => Response.json({ id: business.id })],
  ["ancien site", () => Response.json({ ...stored, website: initialization.website })],
  ["absence de champ téléphone", () => Response.json({ ...stored, phone: undefined })],
  ["204", () => new Response(null, { status: 204 })],
])("conserve les informations saisies si le reçu ne les confirme pas (%s)", async (_kind, result) => {
  fake.fetch.mockResolvedValueOnce(result());
  await open();
  await edit();
  await click("Sauvegarder");
  expect(inputs()[0]).toHaveValue(" Nouveau café ");
  expect(inputs()[2]).toHaveValue("nouveau.example");
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.closed).not.toHaveBeenCalled();
  expect(fake.toast).not.toHaveBeenCalledWith({ title: "Informations mises à jour!" });
  expect(button("Sauvegarder")).toBeDisabled();
  expect(button(reread)).toBeEnabled();
  expect(alert()).toHaveTextContent("Votre saisie est conservée.");
  expect(JSON.parse(String(fake.fetch.mock.calls[0][1].body))).toEqual(updated);
  expect(calls()).toEqual([patch]);
});

it("confirme les trois champs et le propriétaire avec un seul PATCH", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json(stored));
  await open();
  await edit();
  await click("Sauvegarder");
  expect(calls()).toEqual([patch]);
  expect(fake.saved).toHaveBeenCalledTimes(1);
  expect(fake.closed).toHaveBeenCalledTimes(1);
});

it("relit le résultat exact après 204 et n’envoie pas un autre PATCH", async () => {
  fake.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json([stored]));
  await open();
  await edit();
  await click("Sauvegarder");
  expect(fake.saved).not.toHaveBeenCalled();
  await click(reread);
  expect(calls()).toEqual([patch, read]);
  expect(fake.saved).toHaveBeenCalledTimes(1);
  expect(fake.closed).toHaveBeenCalledTimes(1);
});

it("refuse la relecture pour un autre propriétaire, puis permet une décision explicite après la bonne version", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json({ id: business.id }))
    .mockResolvedValueOnce(Response.json([{ ...stored, owner_user_id: other }]))
    .mockResolvedValueOnce(Response.json([{ ...initialization, updated_at: later }]))
    .mockResolvedValueOnce(Response.json(stored));
  await open();
  await edit();
  await click("Sauvegarder");
  await click(reread);
  expect(button("Sauvegarder")).toBeDisabled();
  expect(fake.saved).not.toHaveBeenCalled();
  await click(reread);
  expect(alert()).toHaveTextContent("Les informations relues sont différentes.");
  expect(inputs()[2]).toHaveValue("nouveau.example");
  expect(calls()).toEqual([patch, read, read]);
  await click("Sauvegarder");
  expect(calls()).toEqual([patch, read, read, { ...patch, version: "eq." + later }]);
});

it("ne confirme rien après le départ du compte qui a ouvert l’éditeur", async () => {
  let finish!: (result: Response) => void;
  fake.fetch.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
  await open();
  await edit();
  await click("Sauvegarder");
  const signal = (fake.fetch.mock.calls[0][1] as RequestInit).signal!;
  fake.account = other;
  await open();
  expect(signal.aborted).toBe(true);
  expect(dialog()).toBeNull();
  await act(async () => finish(Response.json(stored)));
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.closed).not.toHaveBeenCalled();
  expect(fake.toast).not.toHaveBeenCalled();
  expect(calls()).toEqual([patch]);
});

it("n’envoie rien pour un site dont l’adresse n’est pas valide", async () => {
  await open();
  await enter(2, "adresse non valide");
  await click("Sauvegarder");
  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Adresse de site web invalide" }));
  expect(fake.fetch).not.toHaveBeenCalled();
});
