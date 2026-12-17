import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedMerchantRoute from "@/components/ProtectedMerchantRoute";
import { AuthProvider } from "@/hooks/useAuth";

const mock = vi.hoisted(() => ({ from: vi.fn(), readRoles: vi.fn(), readOwned: vi.fn(), upsert: vi.fn(), bootstrap: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: mock.from,
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }), getSession: mock.bootstrap },
  },
}));

const account = "marchand-de-recette";
const roleReceipt = { data: [{ role: "merchant" }], error: null };
type RoleReply = { data: Array<{ role: string }> | null; error: { message: string } | null };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  mock.bootstrap.mockResolvedValue({ data: { session: { user: { id: account } } } });
  mock.readRoles.mockResolvedValue(roleReceipt);
  mock.readOwned.mockResolvedValue({ data: [{ id: "fiche-de-recette" }], error: null });
  mock.upsert.mockResolvedValue({ error: null });
  mock.from.mockImplementation((table: string) => {
    if (table === "user_roles") return { select: () => ({ eq: mock.readRoles }), upsert: mock.upsert };
    if (table === "businesses") return { select: () => ({ eq: (column: string, id: string) => ({ limit: () => mock.readOwned(column, id) }) }) };
    throw new Error("Table inattendue");
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/merchant/more"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/merchant/more" element={<ProtectedMerchantRoute><p>Menu privé de recette</p></ProtectedMerchantRoute>} />
          <Route path="/merchant/onboarding" element={<p>Configuration initiale du commerce</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  ));
  // AuthProvider defers the role lookup until the session callback returns.
  await act(async () => {
    await vi.waitFor(() => expect(mock.readRoles).toHaveBeenCalled());
  });
}

function noRepair() {
  expect(mock.readOwned).not.toHaveBeenCalled();
  expect(mock.upsert).not.toHaveBeenCalled();
}

describe("lecture des droits marchands", () => {
  it("attend les rôles avant de chercher une fiche ou d’écrire le rôle déjà attribué", async () => {
    let finishRead!: (result: RoleReply) => void;
    mock.readRoles.mockImplementationOnce(() => new Promise<RoleReply>(resolve => { finishRead = resolve; }));
    await open();
    expect(host).toHaveTextContent("Vérification de l'accès");
    expect(host).not.toHaveTextContent("Menu privé de recette");
    noRepair();
    await act(async () => finishRead(roleReceipt));
    expect(host).toHaveTextContent("Menu privé de recette");
    expect(mock.readRoles).toHaveBeenCalledExactlyOnceWith("user_id", account);
    noRepair();
  });

  it("relit les rôles en cas d’indisponibilité sans consulter les fiches ni écrire", async () => {
    mock.readRoles.mockResolvedValueOnce({ data: null, error: { message: "Lectures des rôles indisponibles" } });
    await open();
    const alert = () => host.querySelector('[role="alert"]');
    await vi.waitFor(() => expect(alert()).toHaveTextContent("Impossible de vérifier l’accès commerçant."));
    expect(host).not.toHaveTextContent("Menu privé de recette");
    noRepair();
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(host).toHaveTextContent("Menu privé de recette");
    expect(mock.readRoles.mock.calls).toEqual([["user_id", account], ["user_id", account]]);
    expect(alert()).toBeNull();
    noRepair();
  });

  it("conserve la réparation d’un rôle réellement absent si la fiche est détenue", async () => {
    mock.readRoles.mockResolvedValueOnce({ data: [], error: null });
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Menu privé de recette"));
    expect(mock.readOwned).toHaveBeenCalledExactlyOnceWith("owner_user_id", account);
    expect(mock.upsert).toHaveBeenCalledExactlyOnceWith({ user_id: account, role: "merchant" },
      { onConflict: "user_id,role", ignoreDuplicates: true });
  });
});
