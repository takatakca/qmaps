import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantDashboard from "@/pages/MerchantDashboard";
import BusinessInfoTab from "@/components/business/BusinessInfoTab";
import { isBusinessOpenNow } from "@/lib/searchFilters";
import { formatDayHours } from "@/lib/businessHours";

const fixtures = vi.hoisted(() => ({ read: vi.fn(), patch: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-merchant" }, loading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixtures.toast }) }));
vi.mock("@/hooks/useMerchantSubscription", () => ({ useMerchantSubscription: () => ({ isFree: true }) }));
vi.mock("@/lib/reviewsWithAuthors", () => ({ fetchReviewsWithAuthors: async () => [] }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (value: string) => void; children: ReactNode }) =>
    <select aria-label="Entreprise active" value={value} onChange={event => onValueChange(event.currentTarget.value)}>{children}</select>,
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => children,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => <option value={value}>{children}</option>,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (table: string) => {
  expect(table).toBe("businesses");
  return {
    select: () => ({ eq: (key: string, user: string) => ({ order: () => fixtures.read(key, user) }) }),
    update: (fields: unknown) => {
      let id: string;
      const response = () => fixtures.patch("id", id, fields);
      const query = {
        eq: (key: string, value: string) => {
          if (key === "id") id = value;
          return query;
        },
        is: () => query,
        select: () => query,
        abortSignal: () => query,
        single: response,
        maybeSingle: response,
      };
      return query;
    },
  };
} } }));

const first = { id: "store-alpha", city: "Montréal", owner_user_id: "qa-merchant",
  updated_at: "2026-12-11T04:00:00Z",
  name: "Atelier Alpha", description: "Rénovation", phone: "555-0100", address: "12 rue Alpha", hours: "8h – 16h", price_level: 1 };
const second = { id: "store-bravo", city: "Laval", owner_user_id: "qa-merchant",
  updated_at: "2026-12-11T04:00:00Z",
  name: "Boulangerie Bravo", description: "Boulangerie artisanale", phone: "555-0200", address: "47 rue Bravo", hours: "7h – 17h", price_level: 3 };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixtures.read.mockReset().mockResolvedValue({ data: [first, second], error: null });
  fixtures.patch.mockReset().mockImplementation((_column, id, fields) => ({
    data: { ...[first, second].find(place => place.id === id), ...fields },
    error: null,
  }));
  fixtures.toast.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const nameField = () => host.querySelector<HTMLInputElement>("input")!;
const formValues = () => [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")].map(field => field.value);
const save = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Sauvegarder");

async function open() {
  await act(async () => root.render(<MemoryRouter initialEntries={["/merchant?tab=edit"]} future={{ v7_startTransition: false, v7_relativeSplatPath: false }}>
    <MerchantDashboard />
  </MemoryRouter>));
  await act(async () => { await vi.dynamicImportSettled(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2)); });
    expect(nameField()).toHaveValue(first.name);
  });
}

async function switchToSecond() {
  const choice = host.querySelector<HTMLSelectElement>('select[aria-label="Entreprise active"]')!;
  await act(async () => {
    choice.value = second.id;
    choice.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(choice.value).toBe(second.id);
}

async function changeName(text: string) {
  const input = nameField();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("editing the selected merchant listing", () => {
  it("loads the selected merchant's data and never saves fields of the previous merchant", async () => {
    await open();
    await changeName("Brouillon Alpha non enregistré");
    await switchToSecond();
    const shown = formValues();
    expect(host).toHaveTextContent(second.address);
    expect(host).not.toHaveTextContent(first.address);
    expect(host).toHaveTextContent(second.hours);
    expect(host).not.toHaveTextContent(first.hours);
    expect(shown).toEqual([second.name, second.description, second.phone]);
    expect(save()).toBeDisabled();
    expect(fixtures.patch).not.toHaveBeenCalled();
    await changeName("Nouveau nom Bravo");
    await act(async () => save()!.click());
    expect(fixtures.patch).toHaveBeenCalledExactlyOnceWith("id", second.id, { name: "Nouveau nom Bravo" });
    expect(fixtures.read).toHaveBeenCalledWith("owner_user_id", "qa-merchant");
  });

  it("ne publie pas un niveau de prix inventé ni les champs non modifiés en changeant le téléphone", async () => {
    const stored = { ...second, description: null, price_level: null };
    fixtures.read.mockImplementation(async () => ({ data: [first, { ...stored }], error: null }));
    fixtures.patch.mockImplementation(async (_column, _id, values) => {
      Object.assign(stored, values);
      return { data: { ...stored }, error: null };
    });

    await open();
    await switchToSecond();
    const phone = host.querySelectorAll<HTMLInputElement>("input")[1];
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(phone, "555-0209");
      phone.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Another ordinary editor renamed the listing after this form loaded.
    stored.name = "Boulangerie Bravo · nouvelle enseigne";
    await act(async () => save()!.click());

    expect(stored).toMatchObject({ phone: "555-0209", name: "Boulangerie Bravo · nouvelle enseigne",
      description: null, price_level: null });
    expect(fixtures.patch).toHaveBeenCalledExactlyOnceWith("id", second.id, { phone: "555-0209" });
    expect([1, 2, 3, 4].every(level => [...host.querySelectorAll("button")]
      .find(button => button.textContent === "$".repeat(level))?.getAttribute("aria-pressed") === "false")).toBe(true);
  });

  it("enregistre un niveau de prix choisi explicitement sans remplacer des coordonnées nulles", async () => {
    const stored = { ...second, description: null, phone: null, price_level: null };
    fixtures.read.mockImplementation(async () => ({ data: [first, { ...stored }], error: null }));
    fixtures.patch.mockImplementation(async (_column, _id, values) => {
      Object.assign(stored, values);
      return { data: { ...stored }, error: null };
    });

    await open();
    await switchToSecond();
    const level = [...host.querySelectorAll("button")].find(button => button.textContent === "$$")!;
    await act(async () => level.click());
    await act(async () => save()!.click());

    expect(fixtures.patch).toHaveBeenCalledExactlyOnceWith("id", second.id, { price_level: 2 });
    expect(stored).toMatchObject({ price_level: 2, description: null, phone: null });
    expect(host.querySelector('button[aria-pressed="true"]')).toHaveTextContent("$$");
  });

  it.each([
    { change: "déménagement", street: "50 rue Nouvelle", unit: "", address: "50 rue Nouvelle", moved: true },
    { change: "adresse équivalente avec local", street: "47  RUE Bravo ", unit: "Local 200", address: "47 RUE Bravo, Local 200", moved: false },
  ])("utilise l’éditeur d’adresse exact pour $change sans écraser la saisie générale", async ({ street, unit, address, moved }) => {
    const stored = { ...second, region: "QC", postal_code: "H7A 1B2", latitude: 45.54 as number | null, longitude: -73.68 as number | null };
    fixtures.read.mockResolvedValue({ data: [first, stored], error: null });
    fixtures.patch.mockImplementation((column: string, id: string, fields: Partial<typeof stored>) => {
      expect([column, id]).toEqual(["id", second.id]);
      Object.assign(stored, fields);
      const { address, city, region, postal_code, latitude, longitude } = stored;
      return { data: { id, address, city, region, postal_code, latitude, longitude }, error: null };
    });

    await open();
    await switchToSecond();
    await changeName("Brouillon boutique Bravo");
    const edit = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Modifier l’adresse")!;
    await act(async () => edit.click());
    expect(fixtures.patch).not.toHaveBeenCalled();
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).toHaveTextContent("Adresse de l'entreprise");
    const inputs = dialog.querySelectorAll("input");
    expect(inputs[0]).toHaveValue(second.address);
    for (const [input, value] of [[inputs[0], street], [inputs[1], unit]] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    const pinNotice = "L’ancien repère sera retiré de la carte.";
    if (moved) expect(dialog).toHaveTextContent(pinNotice);
    else expect(dialog).not.toHaveTextContent(pinNotice);
    expect(fixtures.patch).not.toHaveBeenCalled();
    const submit = [...dialog.querySelectorAll("button")].find(button => button.textContent?.trim() === "Sauvegarder")!;
    await act(async () => submit.click());
    expect(fixtures.patch).toHaveBeenCalledExactlyOnceWith("id", second.id, {
      address, city: second.city, region: "QC", postal_code: "H7A 1B2", ...(moved ? { latitude: null, longitude: null } : {}),
    });
    expect(stored).toMatchObject({ address, latitude: moved ? null : 45.54, longitude: moved ? null : -73.68 });
    expect(fixtures.read).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(host).toHaveTextContent(address);
    expect(nameField()).toHaveValue("Brouillon boutique Bravo");

    await act(async () => save()!.click());
    expect(fixtures.patch).toHaveBeenLastCalledWith("id", second.id, { name: "Brouillon boutique Bravo" });
    expect(stored.address).toBe(address);
  });

  it("met à jour l’horaire public du commerce choisi sans toucher au brouillon général ni aux heures spéciales", async () => {
    const oldMonday = { closed: false, blocks: [{ open: "09:00", close: "17:00" }] };
    const newMonday = { closed: false, blocks: [{ open: "12:00", close: "17:00" }] };
    const special = { "2026-12-25": { closed: true, blocks: [] } };
    const stored = { ...second, hours_json: { monday: oldMonday }, special_hours: special };
    const mondayTen = new Date("2026-11-30T10:00:00-05:00");
    fixtures.read.mockResolvedValue({ data: [first, stored], error: null });
    fixtures.patch.mockImplementation((column: string, id: string, fields: Partial<typeof stored>) => {
      expect([column, id]).toEqual(["id", second.id]);
      Object.assign(stored, fields);
      return { data: { id, hours: stored.hours, hours_json: stored.hours_json }, error: null };
    });
    const publicHost = document.body.appendChild(document.createElement("div"));
    const publicRoot = createRoot(publicHost);
    const renderPublic = () => act(async () => publicRoot.render(<BusinessInfoTab
      hours={stored.hours} hoursJson={stored.hours_json} specialHours={stored.special_hours}
      isOpen={isBusinessOpenNow(stored, mondayTen)} website={null} phone={null} address={stored.address}
      city={stored.city} region="QC" postalCode={null} amenities={null} latitude={null} longitude={null}
    />));
    try {
      await renderPublic();
      expect(publicHost.querySelector("#business-hours")).toHaveTextContent("Ouvert maintenant");
      expect(publicHost.querySelector("#business-hours")).toHaveTextContent(formatDayHours(oldMonday));

      await open();
      await switchToSecond();
      await changeName("Brouillon du commerce Bravo");
      const edit = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Modifier les heures")!;
      await act(async () => edit.click());
      expect(fixtures.patch).not.toHaveBeenCalled();
      const dialog = document.body.querySelector('[role="dialog"]')!;
      const monday = dialog.querySelector<HTMLInputElement>('input[aria-label="Ouverture Lundi, plage 1"]')!;
      expect(monday).toHaveValue("09:00");
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(monday, "12:00");
        monday.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const confirm = [...dialog.querySelectorAll("button")].find(button => button.textContent?.trim() === "Sauvegarder")!;
      await act(async () => confirm.click());
      expect(fixtures.patch).toHaveBeenCalledTimes(1);
      expect(fixtures.patch.mock.calls[0][2]).toEqual({
        hours: expect.stringContaining("Lundi: " + formatDayHours(newMonday)),
        hours_json: expect.objectContaining({ monday: expect.objectContaining(newMonday) }),
      });
      expect(stored.special_hours).toEqual(special);
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(host).toHaveTextContent(stored.hours);
      expect(nameField()).toHaveValue("Brouillon du commerce Bravo");
      expect(fixtures.read).toHaveBeenCalledTimes(1);

      await renderPublic();
      expect(publicHost.querySelector("#business-hours")).toHaveTextContent("Fermé maintenant");
      expect(publicHost.querySelector("#business-hours")).toHaveTextContent(formatDayHours(newMonday));
      expect(publicHost.querySelector("#business-hours")).not.toHaveTextContent(formatDayHours(oldMonday));
      await act(async () => save()!.click());
      expect(fixtures.patch).toHaveBeenLastCalledWith("id", second.id, { name: "Brouillon du commerce Bravo" });
    } finally {
      act(() => publicRoot.unmount());
      publicHost.remove();
    }
  });

  it("does not let a late save for Alpha reload or clear the new draft for Bravo", async () => {
    let finish!: (receipt: { error: null }) => void;
    const pending = new Promise<{ error: null }>(resolve => { finish = resolve; });
    fixtures.patch.mockReturnValueOnce(pending);
    await open();
    await changeName("Atelier Alpha rénové");
    await act(async () => save()!.click());
    await switchToSecond();
    await changeName("Boulangerie Bravo agrandie");
    const readsBeforeReceipt = fixtures.read.mock.calls.length;
    await act(async () => finish({ error: null }));
    expect(fixtures.read).toHaveBeenCalledTimes(readsBeforeReceipt);
    expect(fixtures.toast).not.toHaveBeenCalled();
    expect(nameField()).toHaveValue("Boulangerie Bravo agrandie");
    await act(async () => save()!.click());
    expect(fixtures.patch.mock.calls).toEqual([
      ["id", first.id, { name: "Atelier Alpha rénové" }],
      ["id", second.id, { name: "Boulangerie Bravo agrandie" }],
    ]);
  });
});
