import { afterEach, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ create: vi.fn(), subscribe: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: sdk.create }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

it("registers before the reset route mounts and never sends an update with a different bearer", async () => {
  vi.resetModules();
  vi.stubEnv("VITE_SUPABASE_URL", "https://qmaps.example.invalid/gateway");
  window.history.replaceState(null, "", "/reset-password#type=recovery&access_token=local-recovery-fixture");
  sdk.create.mockImplementation(() => {
    window.history.replaceState(null, "", "/reset-password");
    return { auth: { onAuthStateChange: sdk.subscribe } };
  });
  const fetch = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  const { classicPasswordRecovery } = await import("@/integrations/supabase/client");
  expect(sdk.subscribe).toHaveBeenCalledOnce();
  const observe = sdk.subscribe.mock.calls[0][0];
  observe("PASSWORD_RECOVERY", { user: { id: "fixture" }, access_token: "local-recovery-fixture" });
  const proof = classicPasswordRecovery.snapshot();
  if (proof.status !== "ready") throw new Error("No recovery captured");
  const end = classicPasswordRecovery.beginWrite(proof);
  const forward = sdk.create.mock.calls[0][2].global.fetch;
  const userEndpoint = "https://qmaps.example.invalid/gateway/auth/v1/user";
  await expect(forward(userEndpoint, {
    method: "PUT", headers: { Authorization: "Bearer local-other-fixture" },
  })).rejects.toThrow("session de récupération");
  expect(fetch).not.toHaveBeenCalled();
  await forward(userEndpoint, {
    method: "PUT", headers: { Authorization: "Bearer local-recovery-fixture" },
  });
  expect(fetch).toHaveBeenCalledOnce();
  end?.();
});
