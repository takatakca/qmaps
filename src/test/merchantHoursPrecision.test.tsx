import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EditHoursModal from "@/components/merchant/info/EditHoursModal";
import EditSpecialHoursModal from "@/components/merchant/info/EditSpecialHoursModal";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), saved: vi.fn(), closed: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const day = { closed: false, blocks: [{ open: "09:15", close: "17:45" }] };
const holiday = "2026-12-25";
const business = {
  id: "commerce-de-recette",
  hours_json: { monday: day },
  special_hours: { [holiday]: day },
};
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.saved.mockClear();
  fake.closed.mockClear();
  fake.toast.mockClear();
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe("/rest/v1/businesses");
    expect(url.searchParams.get("id")).toBe("eq." + business.id);
    expect(options.method).toBe("PATCH");
    return Response.json({ id: business.id, ...JSON.parse(String(options.body)) });
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const fixtures = [
  ["les heures hebdomadaires", EditHoursModal, "hours_json", "monday", "Lundi"],
  ["les heures spéciales", EditSpecialHoursModal, "special_hours", holiday, holiday],
] as const;

it.each(fixtures)("affiche et enregistre les minutes exactes dans %s", async (_label, Editor, field, key, label) => {
  await act(async () => root.render(<Editor open business={business} onSaved={fake.saved} onClose={fake.closed} />));
  const dialog = document.querySelector('[role="dialog"]')!;
  const [opening, closing] = [...dialog.querySelectorAll<HTMLInputElement>('input[type="time"], select')];
  expect(opening).toHaveValue(day.blocks[0].open);
  expect(closing).toHaveValue(day.blocks[0].close);
  expect(opening).toHaveAttribute("aria-label", expect.stringContaining(label));
  expect(closing).toHaveAttribute("step", "60");
  expect(fake.fetch).not.toHaveBeenCalled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(closing, "18:20");
    closing.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(closing).toHaveValue("18:20");

  const save = [...dialog.querySelectorAll("button")].find(button => button.textContent?.trim() === "Sauvegarder")!;
  await act(async () => save.click());
  expect(fake.fetch).toHaveBeenCalledTimes(1);
  const values = JSON.parse(String(fake.fetch.mock.calls[0][1].body));
  expect(values[field][key].blocks).toEqual([{ open: "09:15", close: "18:20" }]);
  expect(fake.saved).toHaveBeenCalledTimes(1);
  expect(fake.closed).toHaveBeenCalledTimes(1);
});

it("ne confirme pas la sauvegarde hebdomadaire si le reçu conserve les anciennes plages", async () => {
  fake.fetch.mockImplementationOnce(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.searchParams.get("select")).toBe("id,hours_json,hours");
    const fields = JSON.parse(String(options.body));
    return Response.json({ id: business.id, hours: fields.hours, hours_json: business.hours_json });
  });
  await act(async () => root.render(<EditHoursModal open business={business} onSaved={fake.saved} onClose={fake.closed} />));
  const dialog = document.querySelector('[role="dialog"]')!;
  const input = dialog.querySelector<HTMLInputElement>('input[aria-label="Fermeture Lundi, plage 1"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "18:20");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const save = [...dialog.querySelectorAll("button")].find(button => button.textContent?.trim() === "Sauvegarder")!;
  await act(async () => save.click());
  expect(fake.fetch).toHaveBeenCalledTimes(1);
  expect(fake.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Heures non confirmées" }));
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.closed).not.toHaveBeenCalled();
  expect(input).toHaveValue("18:20");
});
