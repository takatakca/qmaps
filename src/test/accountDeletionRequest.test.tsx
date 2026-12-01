import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteAccount from "@/pages/settings/DeleteAccount";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), toast: vi.fn(), user: { id: "client-a" } as { id: string } | null, authLoading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: fake.authLoading }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: fake.toast }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

type Row = { id: string; user_id: string; status: string; requested_at: string };
type Submission = { id: string; user_id: string; status: "pending"; reason: string | null };
let host: HTMLDivElement;
let root: Root;
let receipts: Row[];
let submits: Submission[];
let writeGate: Promise<void> | undefined;
let readGate: Promise<void> | undefined;
let refuseRead: boolean;
let persist: boolean;
let mutationResponse: ((row: Row) => Response) | undefined;

const requestRow = (id: string, user = "client-a", status = "pending"): Row => ({
  id, user_id: user, status, requested_at: "2026-11-30T10:00:00Z",
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "client-a" };
  fake.authLoading = false;
  fake.toast.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  receipts = [];
  submits = [];
  writeGate = undefined;
  readGate = undefined;
  refuseRead = false;
  persist = false;
  mutationResponse = undefined;
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source);
    expect(url.pathname).toBe("/rest/v1/account_deletion_requests");
    if (options.method === "GET") {
      const user = url.searchParams.get("user_id")?.slice(3);
      const id = url.searchParams.get("id")?.slice(3);
      const response = refuseRead ? Response.json({ message: "Lecture indisponible" }, { status: 503 })
        : Response.json(receipts.filter(row => row.user_id === user &&
          (id ? row.id === id : ["pending", "processing"].includes(row.status))));
      if (user === "client-a") await readGate;
      return response;
    }
    expect(options.method).toBe("POST");
    const body = JSON.parse(String(options.body)) as Submission;
    submits.push(body);
    await writeGate;
    const row = requestRow(body.id, body.user_id);
    if (persist) receipts.push(row);
    return mutationResponse?.(row) ?? Response.json([row], { status: 201 });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function SignIn() {
  const [params] = useSearchParams();
  return <p>Reprendre après connexion {clientAuthDestination(params.get("next"))}</p>;
}

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/settings/delete-account"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/settings/delete-account" element={<DeleteAccount />} />
        <Route path="/auth" element={<SignIn />} />
      </Routes>
    </MemoryRouter>,
  ));
}

const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
const submit = () => button("Soumettre la demande de fermeture");
const methods = () => fake.fetch.mock.calls.map(([, options]) => options.method);
async function press(label: string) {
  const action = button(label);
  expect(action, label).toBeEnabled();
  await act(async () => action!.click());
}
async function draft() {
  const reason = host.querySelector("textarea");
  const input = host.querySelector("input");
  expect(input).toBeEnabled();
  await act(async () => {
    for (const [el, value] of [[reason, "Compte de recette"], [input, "DELETE"]] as const) {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
      el!.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  expect(submit()).toBeEnabled();
}

describe("demande de fermeture du compte classique", () => {
  it("garde le retour exact après connexion et ne lit aucun compte invité", async () => {
    fake.user = null;
    fake.authLoading = true;
    await render();
    expect(host).not.toHaveTextContent("Reprendre après connexion");
    fake.authLoading = false;
    await render();
    expect(host).toHaveTextContent("Reprendre après connexion /settings/delete-account");
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("ne propose aucun envoi tant qu’une lecture en panne n’est pas confirmée", async () => {
    refuseRead = true;
    await render();
    expect(host).toHaveTextContent("Impossible de vérifier vos demandes.");
    expect(submit()).toBeUndefined();
    refuseRead = false;
    await press("Relire mes demandes");
    expect(submit()).toBeDisabled();
    expect(methods()).toEqual(["GET", "GET"]);
    expect(host.querySelector('a[href="/account-deletion-policy"]')).toHaveTextContent("politique de suppression de compte");
  });

  it("confirme un reçu exact et ignore deux clics synchrones", async () => {
    let finish!: () => void;
    writeGate = new Promise<void>(resolve => { finish = resolve; });
    await render();
    await draft();
    const action = submit()!;
    await act(async () => { action.click(); action.click(); });
    expect(methods()).toEqual(["GET", "POST"]);
    expect(fake.toast).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(fake.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Demande enregistrée" }));
    expect(host).toHaveTextContent("Une demande est déjà active.");
    expect(submits[0]).toMatchObject({ user_id: "client-a", status: "pending", reason: "Compte de recette" });
    expect(submits[0].id).toMatch(/^[a-f0-9-]{36}$/i);
  });

  it.each([
    { label: "absent", reply: () => Response.json([]) },
    { label: "étranger", reply: (row: Row) => Response.json([{ ...row, user_id: "client-b" }]) },
    { label: "autre demande", reply: (row: Row) => Response.json([{ ...row, id: "autre" }]) },
  ])("garde la saisie si le reçu est $label, puis confirme l’identifiant par lecture seule", async ({ reply }) => {
    mutationResponse = reply;
    persist = true;
    await render();
    await draft();
    await press("Soumettre la demande de fermeture");
    expect(host).toHaveTextContent("Demande non confirmée.");
    expect(host.querySelector("textarea")).toHaveValue("Compte de recette");
    expect(submit()).toBeDisabled();
    expect(fake.toast).not.toHaveBeenCalled();
    await press("Vérifier ma demande");
    expect(fake.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Demande enregistrée" }));
    expect(methods()).toEqual(["GET", "POST", "GET"]);
    const last = new URL(fake.fetch.mock.lastCall![0]);
    expect(last.searchParams.get("id")).toBe("eq." + submits[0].id);
    expect(last.searchParams.get("user_id")).toBe("eq.client-a");
  });

  it("ne répète pas une demande absente après vérification et conserve le même identifiant pour un nouvel envoi volontaire", async () => {
    mutationResponse = () => Response.json([]);
    await render();
    await draft();
    await press("Soumettre la demande de fermeture");
    await press("Vérifier ma demande");
    expect(host).toHaveTextContent("Aucune demande correspondante n’a été trouvée.");
    expect(submit()).toBeEnabled();
    expect(methods()).toEqual(["GET", "POST", "GET", "GET"]);
    mutationResponse = undefined;
    await press("Soumettre la demande de fermeture");
    expect(submits).toHaveLength(2);
    expect(submits[0].id).toBe(submits[1].id);
  });

  it("n’écrase pas une demande active retrouvée au nom du même compte", async () => {
    mutationResponse = () => Response.json([]);
    await render();
    await draft();
    await press("Soumettre la demande de fermeture");
    receipts = [requestRow("autre-demande", "client-a", "processing")];
    await press("Vérifier ma demande");
    expect(host).toHaveTextContent("Une demande est déjà active.");
    expect(host).toHaveTextContent("En traitement");
    expect(submit()).toBeUndefined();
    expect(methods()).toEqual(["GET", "POST", "GET", "GET"]);
    expect(fake.toast).not.toHaveBeenCalled();
  });

  it("ignore la confirmation tardive d’une écriture quand le compte a changé", async () => {
    let finish!: () => void;
    writeGate = new Promise<void>(resolve => { finish = resolve; });
    await render();
    await draft();
    await press("Soumettre la demande de fermeture");
    fake.user = { id: "client-b" };
    await render();
    expect(host.querySelector("textarea")).toHaveValue("");
    await act(async () => finish());
    expect(host).not.toHaveTextContent("Une demande est déjà active.");
    expect(fake.toast).not.toHaveBeenCalled();
    expect(methods()).toEqual(["GET", "POST", "GET"]);
  });

  it("ignore une réponse de lecture de l’ancien compte", async () => {
    let finish!: () => void;
    readGate = new Promise<void>(resolve => { finish = resolve; });
    receipts = [requestRow("demande-a")];
    await render();
    fake.user = { id: "client-b" };
    await render();
    expect(submit()).toBeDisabled();
    await act(async () => finish());
    expect(host).not.toHaveTextContent("Une demande est déjà active.");
    expect(submit()).toBeDisabled();
    expect(methods()).toEqual(["GET", "GET"]);
  });
});
