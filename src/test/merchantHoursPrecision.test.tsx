import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EditHoursModal from "@/components/merchant/info/EditHoursModal";
import EditSpecialHoursModal from "@/components/merchant/info/EditSpecialHoursModal";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), saved: vi.fn(), closed: vi.fn(), toast: vi.fn(), account: "",
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fake.account }, loading: false }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const day = { closed: false, blocks: [{ open: "09:15", close: "17:45" }] };
const holiday = "2026-12-25";
const owner = "a3840000-0000-4000-8000-000000000001";
const other = "a3840000-0000-4000-8000-000000000002";
const revision = "2026-12-11T03:00:01Z";
const later = "2026-12-11T03:00:02Z";
const business = {
  id: "a3840000-0000-4000-8000-000000000010",
  owner_user_id: owner,
  updated_at: revision,
  hours_json: { monday: day },
  special_hours: { [holiday]: day },
};
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.account = owner;
  fake.saved.mockClear();
  fake.closed.mockClear();
  fake.toast.mockClear();
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe("/rest/v1/businesses");
    expect(url.searchParams.get("id")).toBe("eq." + business.id);
    expect(options.method).toBe("PATCH");
    const fields = { id: business.id, owner_user_id: owner, updated_at: later, ...JSON.parse(String(options.body)) };
    const projection = url.searchParams.get("select")?.split(",") ?? [];
    return Response.json(Object.fromEntries(Object.entries(fields).filter(([key]) => projection.includes(key))));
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

const specialFields = "id,owner_user_id,updated_at,special_hours";
const storedSpecial = (hours: typeof business.special_hours | null) => ({
  id: business.id, owner_user_id: owner, updated_at: later, special_hours: hours,
});
const specialButton = (label: string) => [...document.querySelectorAll('[role="dialog"] button')]
  .find((element): element is HTMLButtonElement => element instanceof HTMLButtonElement && element.textContent?.trim() === label);
const rereadHours = "Vérifier les heures spéciales enregistrées";

async function openSpecial() {
  await act(async () => root.render(<EditSpecialHoursModal open business={business} onSaved={fake.saved} onClose={fake.closed} />));
}

async function changeClosing() {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="Fermeture ${holiday}, plage 1"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "01:20");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

async function clickSpecial(label: string) {
  const button = specialButton(label);
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}

const calls = () => fake.fetch.mock.calls.map(([raw, options]) => ({
  method: options.method,
  select: new URL(raw).searchParams.get("select"),
  id: new URL(raw).searchParams.get("id"),
  account: new URL(raw).searchParams.get("owner_user_id"),
  revision: new URL(raw).searchParams.get("updated_at"),
}));

const patchCall = {
  method: "PATCH", select: specialFields, id: "eq." + business.id, account: "eq." + owner, revision: "eq." + revision,
};
const readCall = { ...patchCall, method: "GET", revision: null };
const editedHours = { [holiday]: { closed: false, blocks: [{ open: "09:15", close: "01:20" }], note: null } };

it.each([
  ["id seul", () => Response.json({ id: business.id })],
  ["autre compte", () => Response.json({ ...storedSpecial(editedHours), owner_user_id: other })],
  ["ancienne plage", () => Response.json(storedSpecial(business.special_hours))],
])("garde la saisie des heures spéciales devant un reçu non confirmé (%s)", async (_name, reply) => {
  fake.fetch.mockResolvedValueOnce(reply());
  await openSpecial();
  const input = await changeClosing();
  await clickSpecial("Sauvegarder");
  expect(input).toHaveValue("01:20");
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.closed).not.toHaveBeenCalled();
  expect(specialButton("Sauvegarder")).toBeDisabled();
  expect(specialButton(rereadHours)).toBeEnabled();
  expect(calls()).toEqual([patchCall]);
});

it("confirme le reçu des heures spéciales après un seul GET exact en cas de 204", async () => {
  fake.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json([{ ...storedSpecial(editedHours),
      special_hours: { [holiday]: { note: null, blocks: [{ close: "01:20", open: "09:15" }], closed: false } },
    }]));
  await openSpecial();
  await changeClosing();
  await clickSpecial("Sauvegarder");
  expect(fake.saved).not.toHaveBeenCalled();
  await clickSpecial(rereadHours);
  expect(calls()).toEqual([patchCall, readCall]);
  expect(fake.saved).toHaveBeenCalledTimes(1);
  expect(fake.closed).toHaveBeenCalledTimes(1);
});

it("ne traite pas l’absence du champ comme la suppression confirmée de la dernière date", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json({ id: business.id, owner_user_id: owner, updated_at: later }))
    .mockResolvedValueOnce(Response.json([storedSpecial(null)]));
  await openSpecial();
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Retirer cette date"]')!.click());
  await clickSpecial("Sauvegarder");
  expect(JSON.parse(String(fake.fetch.mock.calls[0][1].body))).toEqual({ special_hours: null });
  expect(fake.saved).not.toHaveBeenCalled();
  await clickSpecial(rereadHours);
  expect(calls()).toEqual([patchCall, readCall]);
  expect(fake.saved).toHaveBeenCalledTimes(1);
});

it("relit une différence sans renvoyer la modification et exige une nouvelle décision", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json({ id: business.id }))
    .mockResolvedValueOnce(Response.json([storedSpecial(business.special_hours)]))
    .mockResolvedValueOnce(Response.json(storedSpecial(editedHours)));
  await openSpecial();
  const input = await changeClosing();
  await clickSpecial("Sauvegarder");
  await clickSpecial(rereadHours);
  expect(input).toHaveValue("01:20");
  expect(fake.saved).not.toHaveBeenCalled();
  expect(specialButton("Sauvegarder")).toBeEnabled();
  expect(document.querySelector('[role="alert"]')).toHaveTextContent("Les heures relues sont différentes.");
  expect(calls()).toEqual([patchCall, readCall]);
  await clickSpecial("Sauvegarder");
  expect(calls()).toEqual([patchCall, readCall, { ...patchCall, revision: "eq." + later }]);
  expect(fake.saved).toHaveBeenCalledTimes(1);
});

it("ne déverrouille pas une sauvegarde après une relecture dont le calendrier est invalide", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json({ id: business.id }))
    .mockResolvedValueOnce(Response.json([{ ...storedSpecial(null), special_hours: "indisponible" }]));
  await openSpecial();
  await changeClosing();
  await clickSpecial("Sauvegarder");
  await clickSpecial(rereadHours);
  expect(calls()).toEqual([patchCall, readCall]);
  expect(fake.saved).not.toHaveBeenCalled();
  expect(specialButton("Sauvegarder")).toBeDisabled();
  expect(specialButton(rereadHours)).toBeEnabled();
});

it("annule le reçu tardif des heures spéciales après un changement de compte", async () => {
  let finish!: (result: Response) => void;
  fake.fetch.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
  await openSpecial();
  await changeClosing();
  await clickSpecial("Sauvegarder");
  const signal = (fake.fetch.mock.calls[0][1] as RequestInit).signal!;
  fake.account = other;
  await openSpecial();
  expect(signal.aborted).toBe(true);
  await act(async () => finish(Response.json(storedSpecial(editedHours))));
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.closed).not.toHaveBeenCalled();
  expect(fake.toast).not.toHaveBeenCalled();
  expect(calls()).toEqual([patchCall]);
});
