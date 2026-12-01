import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EditAddressModal from "@/components/merchant/info/EditAddressModal";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), saved: vi.fn(), closed: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const business = {
  id: "commerce-de-recette", address: "12 rue de recette", city: "Montréal",
  region: "QC", postal_code: "H2X 1X1", latitude: 45.51, longitude: -73.58,
};
let host: HTMLDivElement;
let root: Root;
let staleReceipt: boolean;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  staleReceipt = false;
  fake.saved.mockClear();
  fake.closed.mockClear();
  fake.toast.mockClear();
  fake.fetch.mockReset().mockImplementation(async (raw: string, options: RequestInit) => {
    const url = new URL(raw);
    expect(url.pathname).toBe("/rest/v1/businesses");
    expect(url.searchParams.get("id")).toBe("eq." + business.id);
    expect(options.method).toBe("PATCH");
    const fields = JSON.parse(String(options.body));
    return Response.json(staleReceipt
      ? { ...business, address: fields.address, city: fields.city }
      : { ...business, ...fields });
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(open = true, listing = business) {
  await act(async () => root.render(<EditAddressModal open={open} business={listing}
    onSaved={fake.saved} onClose={fake.closed} />));
}
const dialog = () => document.querySelector('[role="dialog"]')!;
const payload = () => JSON.parse(String(fake.fetch.mock.calls[0][1].body));
async function enter(index: number, value: string) {
  const field = dialog().querySelectorAll<HTMLInputElement>("input")[index];
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function save() {
  const submit = [...dialog().querySelectorAll("button")].find(button => button.textContent?.trim() === "Sauvegarder")!;
  await act(async () => submit.click());
}

it("met à jour la fiche déménagée sans garder son ancien point sur la carte", async () => {
  await render();
  const originalProvince = dialog().querySelector("select")?.value;
  await enter(0, "50 rue nouvelle");
  await enter(2, "Laval");
  const noticeBeforeSaving = dialog().textContent;
  await save();
  expect(payload()).toMatchObject({ address: "50 rue nouvelle", city: "Laval", latitude: null, longitude: null });
  expect(originalProvince).toBe("QC");
  expect(noticeBeforeSaving).toContain("L’ancien repère sera retiré de la carte.");
  expect(fake.saved).toHaveBeenCalledTimes(1);
  expect(fake.closed).toHaveBeenCalledTimes(1);
});

it("conserve le point après une correction d’espacement ou l’ajout d’un local", async () => {
  await render();
  await enter(0, "12  rue de recette ");
  await enter(1, "Local 200");
  await enter(3, "h2x1x1");
  expect(dialog()).not.toHaveTextContent("L’ancien repère sera retiré");
  await save();
  expect(payload()).toMatchObject({ address: "12 rue de recette, Local 200", postal_code: "h2x1x1" });
  expect(payload()).not.toHaveProperty("latitude");
  expect(payload()).not.toHaveProperty("longitude");
  expect(fake.saved).toHaveBeenCalledTimes(1);
});

it("ne ferme pas le dialogue si le reçu conserve l’ancien point malgré le déménagement", async () => {
  staleReceipt = true;
  await render();
  await enter(2, "Laval");
  await save();
  expect(dialog().querySelector('[role="alert"]')).toHaveTextContent("L’adresse n’a pas été confirmée.");
  expect(dialog().querySelectorAll("input")[2]).toHaveValue("Laval");
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.closed).not.toHaveBeenCalled();
});

it("rouvre l’adresse enregistrée sans reprendre l’ancien brouillon", async () => {
  await render();
  await enter(0, "Adresse abandonnée");
  await render(false);
  await render(true, { ...business, address: "83 adresse confirmée" });
  expect(dialog().querySelectorAll("input")[0]).toHaveValue("83 adresse confirmée");
  expect(fake.fetch).not.toHaveBeenCalled();
});
