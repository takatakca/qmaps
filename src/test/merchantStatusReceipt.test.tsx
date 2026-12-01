import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EditStatusModal from "@/components/merchant/info/EditStatusModal";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), saved: vi.fn(), closed: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const business = { id: "commerce-de-recette", owner_user_id: "marchand-de-recette", status: "open", is_open: true, is_active: true };
let response: "missing" | "different-visibility" | "exact";
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  response = "exact";
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe("/rest/v1/businesses");
    expect(url.searchParams.get("id")).toBe("eq." + business.id);
    expect(options.method).toBe("PATCH");
    const submitted = JSON.parse(String(options.body));
    if (response === "missing") return new Response(null, { status: 204 });
    return Response.json({ ...business, ...submitted, ...(response === "different-visibility" ? { is_active: true } : {}) });
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const dialog = () => document.querySelector('[role="dialog"]')!;
const button = (label: string) => [...dialog().querySelectorAll("button")].find(item => item.textContent?.trim() === label)!;
async function chooseHidden() {
  await act(async () => root.render(<EditStatusModal open business={business}
    onClose={fake.closed} onSaved={fake.saved} />));
  await act(async () => button("Masqué de la liste publique").click());
  await act(async () => button("Sauvegarder").click());
}

it.each(["missing", "different-visibility"] as const)("conserve le choix si le retrait public n’est pas confirmé (%s)", async reply => {
  response = reply;
  await chooseHidden();
  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Statut mis à jour!" }));
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.closed).not.toHaveBeenCalled();
  expect(dialog().querySelector('[role="alert"]')).toHaveTextContent("Votre choix est conservé.");
  expect(button("Masqué de la liste publique")).toHaveAttribute("aria-pressed", "true");
});

it("annonce la mise à jour avec le reçu exact de la fiche et de sa visibilité", async () => {
  await chooseHidden();
  expect(fake.toast).toHaveBeenCalledWith({ title: "Statut mis à jour!" });
  expect(fake.saved).toHaveBeenCalledTimes(1);
  expect(fake.closed).toHaveBeenCalledTimes(1);
  const [input, request] = fake.fetch.mock.calls[0];
  expect(new URL(input).searchParams.get("owner_user_id")).toBe("eq." + business.owner_user_id);
  expect(JSON.parse(String(request.body))).toEqual({ status: "hidden", is_open: false, is_active: false });
});
