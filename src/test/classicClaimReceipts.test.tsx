import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ClaimBusinessModal from "@/components/business/ClaimBusinessModal";

const fake = vi.hoisted(() => ({
  user: { id: "pro-de-recette", email: "pro@example.test" },
  fetch: vi.fn(), toast: vi.fn(), close: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const place = "0ca10000-0000-4000-8000-000000000001";
const verified = { id: "c1a10000-0000-4000-8000-000000000002", business_id: place,
  user_id: "pro-de-recette", status: "pending" };
let host: HTMLDivElement;
let root: Root;
let read: () => Response | Promise<Response>;
let write: () => Response | Promise<Response>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: verified.user_id, email: "pro@example.test" };
  fake.toast.mockReset();
  fake.close.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  read = () => Response.json([]);
  write = () => Response.json(verified, { status: 201 });
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe("/rest/v1/business_claim_requests");
    if (options.method === "GET") {
      expect(url.searchParams.get("business_id")).toBe("eq." + place);
      expect(url.searchParams.get("user_id")).toBe("eq." + fake.user.id);
      expect(url.searchParams.get("status")).toBe("eq.pending");
      return read();
    }
    if (options.method === "POST") return write();
    throw new Error("Unexpected local operation");
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function show() {
  await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <ClaimBusinessModal businessId={place} businessName="Café de recette" open onOpenChange={fake.close} />
  </MemoryRouter>));
}
const dialog = () => document.querySelector('[role="dialog"]')!;
const nameInput = () => dialog().querySelector<HTMLInputElement>('input[maxlength="100"]');
const button = (label: string) => [...dialog().querySelectorAll("button")].find(el => el.textContent?.trim() === label);
const requests = (method: string) => fake.fetch.mock.calls.filter(([, options]) => options.method === method);
async function enter(value: string) {
  await vi.waitFor(() => expect(nameInput()).not.toBeNull());
  await act(async () => {
    const input = nameInput()!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("donne un nom accessible à chaque champ et identifie les deux champs requis", async () => {
  await show();
  await vi.waitFor(() => expect(nameInput()).not.toBeNull());
  const fields = [...dialog().querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  expect(fields).toHaveLength(5);
  const names = ["Votre nom *", "Courriel professionnel *", "Téléphone",
    "URL de preuve (facture, site officiel…)", "Message"];
  fields.forEach((field, index) => {
    expect(field).toHaveAccessibleName(names[index]);
    expect(field.labels).toHaveLength(1);
    if (index < 2) expect(field).toBeRequired();
    else expect(field).not.toBeRequired();
  });
  expect(requests("POST")).toHaveLength(0);
});

it("ne présente pas le formulaire tant que l’absence de demande n’a pas été vérifiée", async () => {
  read = () => Response.json({ message: "Service temporairement indisponible" }, { status: 503 });
  await show();
  await vi.waitFor(() => expect(dialog().querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier votre demande de revendication."));
  expect(nameInput()).toBeNull();
  expect(button("Envoyer la demande")).toBeUndefined();
  read = () => Response.json([]);
  await act(async () => button("Réessayer")?.click());
  await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
  expect(requests("GET")).toHaveLength(2);
  expect(requests("POST")).toHaveLength(0);
});

it("relit la demande à l’envoi et ne double pas une demande déposée dans un autre onglet", async () => {
  await show();
  await enter("Responsable de recette");
  expect(requests("GET")).toHaveLength(1);
  read = () => Response.json([verified]);
  await act(async () => button("Envoyer la demande")?.click());
  expect(requests("POST")).toHaveLength(0);
  expect(requests("GET")).toHaveLength(2);
  expect(dialog()).toHaveTextContent("Votre demande de revendication est en cours de vérification.");
  expect(fake.close).not.toHaveBeenCalled();
});

it("conserve la saisie sans envoyer si la relecture juste avant l’envoi échoue", async () => {
  await show();
  await enter("Responsable de recette");
  read = () => Response.json({ message: "Lecture indisponible" }, { status: 503 });
  await act(async () => button("Envoyer la demande")?.click());
  expect(requests("POST")).toHaveLength(0);
  expect(nameInput()).toHaveValue("Responsable de recette");
  expect(dialog().querySelector('[role="alert"]')).toHaveTextContent("Aucun envoi n’a été tenté.");

  read = () => Response.json([]);
  await act(async () => button("Envoyer la demande")?.click());
  expect(requests("GET")).toHaveLength(3);
  expect(requests("POST")).toHaveLength(1);
});

it("annule la relecture de l’ancien compte avant tout envoi", async () => {
  await show();
  await enter("Responsable précédent");
  let finish!: (response: Response) => void;
  read = () => new Promise<Response>(resolve => { finish = resolve; });
  await act(async () => button("Envoyer la demande")?.click());
  const previousCheck = requests("GET")[1][1].signal;
  expect(requests("POST")).toHaveLength(0);

  fake.user = { id: "autre-pro-de-recette", email: "autre@example.test" };
  read = () => Response.json([]);
  await show();
  await act(async () => finish(Response.json([])));
  expect(previousCheck.aborted).toBe(true);
  expect(nameInput()).toHaveValue("");
  expect(requests("POST")).toHaveLength(0);
});

it("ne remplace pas une demande en attente confirmée par le formulaire", async () => {
  read = () => Response.json([verified]);
  await show();
  await vi.waitFor(() => expect(dialog()).toHaveTextContent("Votre demande de revendication est en cours de vérification."));
  expect(nameInput()).toBeNull();
  expect(requests("POST")).toHaveLength(0);
});

it.each([null, { ...verified, business_id: "autre-fiche" }, { ...verified, status: "approved" }])(
  "conserve le formulaire sans annoncer de succès si le reçu n’est pas confirmé (%j)",
  async receipt => {
    write = () => Response.json(receipt, { status: 201 });
    await show();
    await enter("Responsable de recette");
    await act(async () => button("Envoyer la demande")?.click());
    await vi.waitFor(() => expect(dialog().querySelector('[role="alert"]')).toHaveTextContent("L’envoi n’a pas été confirmé."));
    expect(nameInput()).toHaveValue("Responsable de recette");
    expect(fake.close).not.toHaveBeenCalled();
    expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Demande envoyée" }));
    expect(requests("POST")).toHaveLength(1);
  },
);

it("n’envoie qu’une fois et annonce la bonne demande seulement après le reçu", async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  write = () => pending.then(response => response.clone());
  await show();
  await enter("Responsable de recette");
  await act(async () => {
    const send = button("Envoyer la demande")!;
    send.click();
    send.click();
  });
  const posts = requests("POST");
  expect(fake.close).not.toHaveBeenCalled();
  await act(async () => finish(Response.json(verified, { status: 201 })));
  expect(posts).toHaveLength(1);
  expect(new URL(String(posts[0][0])).searchParams.get("select")).toBe("id,business_id,user_id,status");
  expect(fake.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Demande envoyée" }));
  expect(fake.close).toHaveBeenCalledExactlyOnceWith(false);
});

it("ne reprend pas les champs de l’ancien compte après un changement", async () => {
  await show();
  await enter("Responsable précédent");
  fake.user = { id: "autre-pro-de-recette", email: "autre@example.test" };
  await show();
  await vi.waitFor(() => expect(nameInput()).toHaveValue(""));
  expect(dialog().querySelector('input[type="email"]')).toHaveValue("autre@example.test");
  expect(requests("POST")).toHaveLength(0);
});

it("relit le vrai statut après une réponse perdue sans renvoyer la demande", async () => {
  write = () => new Response(null, { status: 503 });
  await show();
  await enter("Responsable de recette");
  await act(async () => button("Envoyer la demande")?.click());
  await vi.waitFor(() => expect(button("Envoyer la demande")).toBeDisabled());
  read = () => Response.json([verified]);
  await act(async () => button("Vérifier le statut")?.click());
  await vi.waitFor(() => expect(dialog()).toHaveTextContent("Votre demande de revendication est en cours de vérification."));
  expect(requests("GET")).toHaveLength(3);
  expect(requests("POST")).toHaveLength(1);
  expect(fake.close).not.toHaveBeenCalled();
  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Demande envoyée" }));
});

it("ne ferme pas la boîte du nouveau compte après une ancienne réponse", async () => {
  let finish!: (response: Response) => void;
  write = () => new Promise<Response>(resolve => { finish = resolve; });
  await show();
  await enter("Responsable précédent");
  await act(async () => button("Envoyer la demande")?.click());
  expect(requests("POST")).toHaveLength(1);
  fake.user = { id: "autre-pro-de-recette", email: "autre@example.test" };
  await show();
  await act(async () => finish(Response.json(verified, { status: 201 })));
  await vi.waitFor(() => expect(nameInput()).toHaveValue(""));
  expect(fake.close).not.toHaveBeenCalled();
  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Demande envoyée" }));
});
