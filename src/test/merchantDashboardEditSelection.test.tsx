import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantDashboard from "@/pages/MerchantDashboard";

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
    update: (fields: unknown) => ({ eq: (key: string, id: string) => fixtures.patch(key, id, fields) }),
  };
} } }));

const first = { id: "store-alpha", city: "Montréal", owner_user_id: "qa-merchant",
  name: "Atelier Alpha", description: "Rénovation", phone: "555-0100", address: "12 rue Alpha", hours: "8h – 16h", price_level: 1 };
const second = { id: "store-bravo", city: "Laval", owner_user_id: "qa-merchant",
  name: "Boulangerie Bravo", description: "Boulangerie artisanale", phone: "555-0200", address: "47 rue Bravo", hours: "7h – 17h", price_level: 3 };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixtures.read.mockReset().mockResolvedValue({ data: [first, second], error: null });
  fixtures.patch.mockReset().mockResolvedValue({ error: null });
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
  await act(async () => root.render(<MemoryRouter initialEntries={["/merchant?tab=edit"]}>
    <MerchantDashboard />
  </MemoryRouter>));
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

function patchFields({ name, description, phone, address, hours, price_level }: typeof second) {
  return { name, description, phone, address, hours, price_level };
}

describe("editing the selected merchant listing", () => {
  it("loads the selected merchant's data and never saves fields of the previous merchant", async () => {
    await open();
    await changeName("Brouillon Alpha non enregistré");
    await switchToSecond();
    const shown = formValues();
    await act(async () => save()!.click());
    expect(shown).toEqual([second.name, second.description, second.phone, second.address, second.hours]);
    expect(fixtures.patch).toHaveBeenCalledExactlyOnceWith("id", second.id, patchFields(second));
    expect(fixtures.read).toHaveBeenCalledWith("owner_user_id", "qa-merchant");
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
      ["id", first.id, patchFields({ ...first, name: "Atelier Alpha rénové" })],
      ["id", second.id, patchFields({ ...second, name: "Boulangerie Bravo agrandie" })],
    ]);
  });
});
