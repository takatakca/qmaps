import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminUsers from "@/pages/admin/AdminUsers";

const api = vi.hoisted(() => ({ from: vi.fn(), recent: vi.fn(), select: vi.fn(), byId: vi.fn(), exact: vi.fn(), actor: "admin-a" }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from, rpc: api.recent } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: api.actor } }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const oldId = "b9850000-3af3-41fa-8c87-000000000001";
const otherId = "b9850000-3af3-41fa-8c87-000000000002";
const older = { id: oldId, display_name: "Ancien profil de recette", avatar_url: null, created_at: "2026-04-18T12:00:00Z" };
const recent = { ...older, id: otherId, display_name: "Profil récent de recette", email: "recent@example.test" };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  api.actor = "admin-a";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.recent.mockImplementation(() => {
    const response = { data: [recent], error: null };
    return { abortSignal: () => Promise.resolve(response), then: Promise.resolve(response).then.bind(Promise.resolve(response)) };
  });
  api.from.mockReturnValue({ select: api.select });
  api.select.mockReturnValue({ eq: api.byId });
  api.byId.mockReturnValue({ abortSignal: () => ({ maybeSingle: api.exact }) });
  api.exact.mockResolvedValue({ data: older, error: null });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function open() { await act(async () => root.render(<AdminUsers />)); }
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
async function click(label: string) {
  expect(button(label), label).toBeEnabled();
  await act(async () => button(label)!.click());
}
async function lookup(value: string) {
  const field = host.querySelector<HTMLInputElement>("input#admin-profile-id");
  expect(field).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Rechercher le profil");
}

describe("Classic admin profile lookup", () => {
  it("finds an older profile outside the recent list without selecting or displaying its email", async () => {
    api.exact.mockResolvedValueOnce({ data: { ...older, email: "must-not-render@example.test" }, error: null });
    await open();
    expect(host).toHaveTextContent("100 profils les plus récents");
    expect(host).not.toHaveTextContent(older.display_name);
    await lookup(` ${oldId.toUpperCase()} `);
    expect(api.from).toHaveBeenCalledExactlyOnceWith("profiles");
    expect(api.select).toHaveBeenCalledExactlyOnceWith("id,display_name,avatar_url,created_at");
    expect(api.byId).toHaveBeenCalledExactlyOnceWith("id", oldId);
    expect(host).toHaveTextContent(older.display_name);
    expect(host).not.toHaveTextContent("must-not-render@example.test");
    expect(host).not.toHaveTextContent(recent.email);
    expect(api.recent).toHaveBeenCalledExactlyOnceWith("admin_list_profiles", { _limit: 100 });
  });

  it("does not call another read for an invalid identifier or expose a mismatched response", async () => {
    await open();
    await lookup("pas-un-uuid");
    expect(api.exact).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("identifiant UUID");
    api.exact.mockResolvedValueOnce({ data: { ...older, id: otherId }, error: null });
    await lookup(oldId);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire le profil");
    expect(host).not.toHaveTextContent(older.display_name);
  });

  it("retries the exact lookup after a refusal and does not mistake a refusal for absence", async () => {
    api.exact.mockResolvedValueOnce({ data: null, error: { message: "Session momentanément indisponible" } });
    await open();
    await lookup(oldId);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire le profil");
    expect(host).not.toHaveTextContent("Aucun profil trouvé");
    await click("Réessayer");
    expect(api.byId.mock.calls).toEqual([["id", oldId], ["id", oldId]]);
    expect(api.recent).toHaveBeenCalledTimes(1);
    expect(host).toHaveTextContent(older.display_name);
  });

  it("distinguishes an unavailable recent list from an empty list", async () => {
    const denied = { data: null, error: { message: "Service indisponible" } };
    api.recent.mockImplementationOnce(() => ({ abortSignal: async () => denied, then: (next: (value: typeof denied) => void) => Promise.resolve(denied).then(next) }));
    await open();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire les profils récents");
    expect(host).not.toHaveTextContent("Aucun utilisateur.");
    await click("Réessayer");
    expect(host).toHaveTextContent(recent.display_name);
  });
});
