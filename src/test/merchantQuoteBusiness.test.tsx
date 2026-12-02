import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SubmitQuoteSheet from "@/components/projects/SubmitQuoteSheet";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), createQuote: vi.fn(), toast: vi.fn(), owner: { id: "pro-de-recette" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/hooks/useProjectQuotes", () => ({ useProjectQuotes: () => ({ createQuote: fake.createQuote }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const alpha = { id: "fiche-alpha", name: "Commerce Alpha" };
const beta = { id: "fiche-beta", name: "Commerce Bêta" };
const project = "projet-de-recette";
let host: HTMLDivElement;
let root: Root;
let catalogueFailed: boolean;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  catalogueFailed = false;
  fake.createQuote.mockReset().mockResolvedValue({ data: { id: "devis-de-recette" }, error: null });
  fake.toast.mockClear();
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe("/rest/v1/businesses");
    expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
    expect(options.method).toBe("GET");
    return catalogueFailed ? Response.json({ message: "Lecture indisponible" }, { status: 503 })
      : Response.json([alpha, beta]);
  });
});

afterEach(() => {
  act(() => root.unmount());
  sessionStorage.clear();
  host.remove();
  vi.unstubAllGlobals();
});

const dialog = () => document.querySelector('[role="dialog"]')!;
const button = (label: string) => [...dialog().querySelectorAll("button")].find(item => item.textContent?.trim() === label);
async function open() {
  await act(async () => root.render(<SubmitQuoteSheet open onOpenChange={vi.fn()} projectRequestId={project} />));
}
async function enterMessage(message: string) {
  const input = dialog().querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, message);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("choisit le commerce déjà sélectionné et prépare l’offre sous cette fiche", async () => {
  saveMerchantBusinessId(fake.owner.id, beta.id);
  await open();
  await enterMessage("Nous sommes disponibles la semaine prochaine.");
  await act(async () => button("Envoyer le devis")?.click());

  expect(fake.createQuote).toHaveBeenCalledExactlyOnceWith({
    project_request_id: project, business_id: beta.id, message: "Nous sommes disponibles la semaine prochaine.",
    quoted_price_min: null, quoted_price_max: null,
  });
  expect(dialog().querySelector('[role="combobox"]')).toHaveTextContent(beta.name);
  expect(fake.fetch).toHaveBeenCalledTimes(1);
});

it("n’utilise pas une préférence absente du catalogue réellement retourné", async () => {
  saveMerchantBusinessId(fake.owner.id, "ancienne-fiche");
  await open();
  expect(dialog().querySelector('[role="combobox"]')).toHaveTextContent(alpha.name);
  expect(fake.createQuote).not.toHaveBeenCalled();
});

it("préserve le message et relance seulement le catalogue si la première lecture est indisponible", async () => {
  catalogueFailed = true;
  saveMerchantBusinessId(fake.owner.id, beta.id);
  await open();
  await enterMessage("Détails de notre disponibilité.");

  expect(dialog().querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger vos commerces.");
  expect(dialog()).not.toHaveTextContent("Vous devez posséder une entreprise");
  expect(button("Envoyer le devis")).toBeDisabled();
  catalogueFailed = false;
  await act(async () => button("Réessayer")?.click());

  expect(dialog().querySelector('[role="combobox"]')).toHaveTextContent(beta.name);
  expect(dialog().querySelector("textarea")).toHaveValue("Détails de notre disponibilité.");
  expect(fake.fetch).toHaveBeenCalledTimes(2);
  expect(fake.createQuote).not.toHaveBeenCalled();
});

async function enterPrice(bound: "min" | "max", price: string) {
  const input = dialog().querySelectorAll<HTMLInputElement>('input[type="number"]')[bound === "min" ? 0 : 1];
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, price);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

it.each([
  ["200", "100", "Le prix minimum ne peut pas dépasser le prix maximum."],
  ["-5", "100", "Entrez des montants positifs ou nuls."],
  ["25", "-1", "Entrez des montants positifs ou nuls."],
])("ne transmet pas la fourchette invalide %s–%s et garde le brouillon", async (min, max, error) => {
  saveMerchantBusinessId(fake.owner.id, beta.id);
  await open();
  const minInput = await enterPrice("min", min);
  const maxInput = await enterPrice("max", max);
  await enterMessage("Devis de recette à ajuster.");
  await act(async () => button("Envoyer le devis")?.click());

  expect(fake.createQuote).not.toHaveBeenCalled();
  expect(dialog().querySelector('[role="alert"]')).toHaveTextContent(error);
  expect(minInput).toHaveValue(Number(min));
  expect(maxInput).toHaveValue(Number(max));
  expect(dialog().querySelector("textarea")).toHaveValue("Devis de recette à ajuster.");

  await enterPrice("min", "80.50");
  await enterPrice("max", "100");
  await act(async () => button("Envoyer le devis")?.click());
  expect(fake.createQuote).toHaveBeenCalledExactlyOnceWith({
    project_request_id: project, business_id: beta.id, message: "Devis de recette à ajuster.",
    quoted_price_min: 80.50, quoted_price_max: 100,
  });
});

it.each([
  ["min", "0", 0, null],
  ["max", "135.25", null, 135.25],
])("accepte une borne %s seule et conserve la valeur explicite", async (bound, text, min, max) => {
  await open();
  await enterPrice(bound as "min" | "max", text as string);
  await act(async () => button("Envoyer le devis")?.click());
  expect(fake.createQuote).toHaveBeenCalledExactlyOnceWith({
    project_request_id: project, business_id: alpha.id, message: null,
    quoted_price_min: min, quoted_price_max: max,
  });
});
