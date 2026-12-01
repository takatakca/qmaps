import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import ResetPassword from "@/pages/ResetPassword";
import { classicPasswordRecovery } from "@/integrations/supabase/client";
import { createClassicPasswordRecovery } from "@/lib/classicPasswordRecovery";

const mock = vi.hoisted(() => ({ getUser: vi.fn(), updateUser: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClassicPasswordRecovery } = await import("@/lib/classicPasswordRecovery");
  let recovery = createClassicPasswordRecovery("local-session-fixture");
  return {
    get classicPasswordRecovery() { return recovery; },
    resetRecovery: () => { recovery = createClassicPasswordRecovery("local-session-fixture"); },
    supabase: { auth: { getUser: mock.getUser, updateUser: mock.updateUser,
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) } },
  };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mock.toast }) }));

const viewer = { id: "recovery-fixture-viewer" } as Session["user"];
const session = { user: viewer, access_token: "local-session-fixture" } as Session;
let host: HTMLElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const client = await import("@/integrations/supabase/client") as unknown as { resetRecovery(): void };
  client.resetRecovery();
  mock.getUser.mockReset().mockResolvedValue({ data: { user: viewer }, error: null });
  mock.updateUser.mockReset().mockResolvedValue({ data: { user: viewer }, error: null });
  mock.toast.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(<StrictMode><MemoryRouter initialEntries={["/reset-password"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes><Route path="/reset-password" element={<ResetPassword />} /><Route path="/" element={<p>Accueil de recette</p>} /></Routes>
  </MemoryRouter></StrictMode>));
}

const fill = () => {
  for (const input of host.querySelectorAll("input")) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "mot de passe local");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
};
const submit = () => host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

it("does not open the form for a URL marker or an ordinary session without a recovery confirmation", async () => {
  window.history.replaceState(null, "", "/reset-password#type=recovery");
  classicPasswordRecovery.observe("INITIAL_SESSION", session);
  await open();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(host).toHaveTextContent("Lien invalide");
  expect(host.querySelector("form")).toBeNull();
  expect(mock.updateUser).not.toHaveBeenCalled();
});

it("uses the SDK recovery event received before the lazy page mounts and confirms one update", async () => {
  classicPasswordRecovery.observe("PASSWORD_RECOVERY", session);
  await open();
  expect(host.querySelector("form")).not.toBeNull();
  await act(async () => fill());
  await act(async () => { submit(); submit(); });
  expect(mock.updateUser).toHaveBeenCalledExactlyOnceWith({ password: "mot de passe local" });
  expect(host).toHaveTextContent("Accueil de recette");
  expect(classicPasswordRecovery.snapshot().status).toBe("invalid");
});

it("does not update a different account even if Auth returns a valid ordinary user", async () => {
  classicPasswordRecovery.observe("PASSWORD_RECOVERY", session);
  mock.getUser.mockResolvedValue({ data: { user: { id: "other-fixture" } }, error: null });
  await open();
  await act(async () => fill());
  await act(async () => { submit(); });
  expect(mock.updateUser).not.toHaveBeenCalled();
  expect(host).toHaveTextContent("Lien invalide");
});

it("retains the form without claiming success when Auth returns no matching update receipt", async () => {
  classicPasswordRecovery.observe("PASSWORD_RECOVERY", session);
  mock.updateUser.mockResolvedValue({ data: { user: null }, error: null });
  await open();
  await act(async () => fill());
  await act(async () => { submit(); });
  expect(mock.updateUser).toHaveBeenCalledOnce();
  expect(host.querySelector("input")).toHaveValue("mot de passe local");
  expect(host).toHaveTextContent("La mise à jour n’a pas été confirmée");
  expect(host).not.toHaveTextContent("Accueil de recette");
});

it("invalidates the in-memory proof if the browser switches Auth sessions", () => {
  const flow = createClassicPasswordRecovery("local-session-fixture");
  flow.observe("PASSWORD_RECOVERY", session);
  const proof = flow.snapshot();
  expect(proof.status).toBe("ready");
  flow.observe("SIGNED_IN", session);
  expect(flow.snapshot()).toBe(proof);
  if (proof.status !== "ready") throw new Error("Expected recovery");
  const finish = flow.beginWrite(proof);
  expect(flow.allowsAuthUserUpdate("Bearer local-session-fixture")).toBe(true);
  expect(flow.allowsAuthUserUpdate("Bearer different-local-session")).toBe(false);
  flow.observe("SIGNED_IN", { ...session, access_token: "different-local-session" });
  expect(flow.allowsAuthUserUpdate("Bearer local-session-fixture")).toBe(false);
  finish?.();
  expect(flow.snapshot().status).toBe("invalid");
  flow.observe("SIGNED_IN", session);
  expect(flow.snapshot().status).toBe("invalid");
});

it("does not accept a recovery notification for a different tab's callback", () => {
  const flow = createClassicPasswordRecovery("local-session-fixture");
  flow.observe("PASSWORD_RECOVERY", { ...session, access_token: "different-local-session" });
  expect(flow.snapshot().status).not.toBe("ready");
});
