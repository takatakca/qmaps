// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";

type RoleReply = { data: Array<{ role: string }> | null; error: { message: string } | null };

const mock = vi.hoisted(() => ({
  onAuth: null as null | ((event: string, session: Session | null) => void),
  requests: [] as Array<{ id: string; resolve: (value: RoleReply) => void; reject: (reason: unknown) => void }>,
  initial: null as null | ((value: { data: { session: Session | null } }) => void),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      expect(table).toBe("user_roles");
      return {
        select: (columns: string) => {
          expect(columns).toBe("role");
          return {
            eq: (key: string, id: string) => {
              expect(key).toBe("user_id");
              return new Promise((resolve, reject) => mock.requests.push({ id, resolve, reject }));
            },
          };
        },
      };
    },
    auth: {
      onAuthStateChange: (fn: typeof mock.onAuth) => {
        mock.onAuth = fn;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      getSession: () => new Promise((resolve) => { mock.initial = resolve; }),
      signOut: vi.fn(async () => ({})),
      signUp: vi.fn(async () => ({ error: null })),
      signInWithPassword: vi.fn(async () => ({ error: null })),
    },
  },
}));

import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import ProtectedAdminRoute from "@/components/ProtectedAdminRoute";
import { AuthProvider, useAuth } from "@/hooks/useAuth";

const Observe = () => {
  const { user, isAdmin, isMerchant } = useAuth();
  return <div data-testid="auth">{user?.id ?? "none"}:{String(isAdmin)}:{String(isMerchant)}</div>;
};
const asSession = (id: string) => ({ user: { id } } as Session);

const mounted: Array<{ host: HTMLDivElement; root: Root }> = [];
const mount = (child = <Observe />): HTMLDivElement => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => { root.render(<AuthProvider>{child}</AuthProvider>); });
  mounted.push({ host, root });
  return host;
};
const read = (host: HTMLDivElement) => host.querySelector('[data-testid="auth"]')?.textContent;
const until = async (assertion: () => void): Promise<void> => {
  let lastError: unknown;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { assertion(); return; } catch (error) { lastError = error; }
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
  throw lastError;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mock.onAuth = null;
  mock.initial = null;
  mock.requests.length = 0;
});
afterEach(() => {
  for (const { host, root } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
  vi.unstubAllGlobals();
});

const auditPath = "/admin/audit-logs";
const Unavailable = "Impossible de vérifier l’accès à l’administration.";
const Location = () => {
  const { pathname, search } = useLocation();
  return <output data-testid="location">{pathname + search}</output>;
};
const openProtectedAudit = () => mount(
  <MemoryRouter initialEntries={[auditPath]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Location />
    <Routes>
      <Route path={auditPath} element={<ProtectedAdminRoute><span>Journal privé</span></ProtectedAdminRoute>} />
      <Route path="/" element={<span>Accueil</span>} />
      <Route path="/auth" element={<span>Connexion</span>} />
    </Routes>
  </MemoryRouter>,
);
const retryButton = (host: HTMLElement) => [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");

describe("AuthProvider account-scoped privileges", () => {
  it("ignores delayed admin roles and bootstrap sessions from another user", async () => {
    const host = mount();
    act(() => { mock.onAuth?.("SIGNED_IN", asSession("alice")); });
    await until(() => expect(mock.requests.some((r) => r.id === "alice")).toBe(true));

    act(() => { mock.onAuth?.("SIGNED_IN", asSession("bob")); });
    expect(read(host)).toBe("bob:false:false");

    await act(async () => {
      mock.requests.find((r) => r.id === "alice")!.resolve({ data: [{ role: "admin" }], error: null });
    });
    expect(read(host)).toBe("bob:false:false");

    await until(() => expect(mock.requests.some((r) => r.id === "bob")).toBe(true));
    await act(async () => {
      mock.requests.find((r) => r.id === "bob")!.resolve({ data: [{ role: "user" }], error: null });
    });
    await act(async () => { mock.initial?.({ data: { session: asSession("alice") } }); });
    expect(read(host)).toBe("bob:false:false");
  });

  it("keeps a direct console visit open until its own authenticated role arrives", async () => {
    const host = mount(
      <MemoryRouter initialEntries={["/console"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/console" element={<ProtectedAdminRoute><span>Console ouverte</span></ProtectedAdminRoute>} />
          <Route path="*" element={<span>Accès refusé</span>} />
        </Routes>
      </MemoryRouter>,
    );
    act(() => { mock.initial?.({ data: { session: asSession("operator") } }); });
    await until(() => expect(mock.requests.some((r) => r.id === "operator")).toBe(true));
    expect(host.textContent).toContain("Vérification");
    await act(async () => { mock.requests.find((r) => r.id === "operator")!.resolve({ data: [{ role: "admin" }], error: null }); });
    expect(host.textContent).toBe("Console ouverte");
  });

  it.each(["resolved 503", "thrown transport error"])("keeps the private route closed but retryable after %s", async failure => {
    const host = openProtectedAudit();
    act(() => { mock.initial?.({ data: { session: asSession("operator") } }); });
    await until(() => expect(mock.requests.map(request => request.id)).toEqual(["operator"]));
    await act(async () => {
      if (failure === "resolved 503") mock.requests[0].resolve({ data: null, error: { message: "Service indisponible" } });
      else mock.requests[0].reject(new TypeError("Failed to fetch"));
    });
    expect(host.querySelector('[data-testid="location"]')).toHaveTextContent(auditPath);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent(Unavailable);
    expect(host).not.toHaveTextContent("Journal privé");
    expect(mock.requests).toHaveLength(1);
    expect(retryButton(host)).toBeEnabled();
    await act(async () => retryButton(host)!.click());
    expect(mock.requests.map(request => request.id)).toEqual(["operator", "operator"]);
    expect(host).not.toHaveTextContent("Journal privé");
    await act(async () => mock.requests[1].resolve({ data: [{ role: "admin" }], error: null }));
    expect(host.querySelector('[data-testid="location"]')).toHaveTextContent(auditPath);
    expect(host).toHaveTextContent("Journal privé");
    expect(host).not.toHaveTextContent(Unavailable);
  });

  it("still leaves the admin route after a confirmed non-admin role read", async () => {
    const host = openProtectedAudit();
    act(() => { mock.initial?.({ data: { session: asSession("visitor") } }); });
    await until(() => expect(mock.requests.map(request => request.id)).toEqual(["visitor"]));
    await act(async () => mock.requests[0].resolve({ data: [{ role: "user" }], error: null }));
    expect(host).toHaveTextContent("Accueil");
    expect(host).not.toHaveTextContent("Journal privé");
    expect(retryButton(host)).toBeUndefined();
  });

  it("does not unlock the private route with a retry result from a previous account", async () => {
    const host = openProtectedAudit();
    act(() => { mock.onAuth?.("SIGNED_IN", asSession("previous")); });
    await until(() => expect(mock.requests.map(request => request.id)).toEqual(["previous"]));
    await act(async () => mock.requests[0].resolve({ data: null, error: { message: "Service indisponible" } }));
    expect(retryButton(host)).toBeEnabled();
    await act(async () => retryButton(host)!.click());
    act(() => { mock.onAuth?.("SIGNED_IN", asSession("current")); });
    await until(() => expect(mock.requests.map(request => request.id)).toEqual(["previous", "previous", "current"]));
    await act(async () => mock.requests[1].resolve({ data: [{ role: "admin" }], error: null }));
    expect(host).not.toHaveTextContent("Journal privé");
    await act(async () => mock.requests[2].resolve({ data: [{ role: "user" }], error: null }));
    expect(host).toHaveTextContent("Accueil");
  });

  it("drops pending privileged results after signout", async () => {
    const host = mount();
    act(() => { mock.onAuth?.("SIGNED_IN", asSession("alice")); });
    await until(() => expect(mock.requests.some((r) => r.id === "alice")).toBe(true));
    act(() => { mock.onAuth?.("SIGNED_OUT", null); });
    await act(async () => {
      mock.requests.find((r) => r.id === "alice")!.resolve({ data: [{ role: "admin" }], error: null });
    });
    expect(read(host)).toBe("none:false:false");
  });
});
