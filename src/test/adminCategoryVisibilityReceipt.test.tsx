import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminCategories from "@/pages/admin/AdminCategories";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const category = {
  id: "qa-taxonomy", name: "Plomberie", slug: "plomberie", icon: null, parent_id: null,
  is_active: true, sort_order: 20, category_type: "service",
};
let host: HTMLDivElement;
let root: Root;
let stored: typeof category;
let respond: (active: boolean) => Response | Promise<Response>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.toast.mockReset();
  stored = { ...category };
  respond = active => {
    stored = { ...stored, is_active: active };
    return Response.json({ id: stored.id, is_active: active });
  };
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === "/rest/v1/admin_audit_logs" && options.method === "POST") {
      return new Response(null, { status: 204 });
    }
    expect(url.pathname).toBe("/rest/v1/categories");
    if (options.method === "GET") return Response.json([stored]);
    expect(options.method).toBe("PATCH");
    expect(url.searchParams.get("id")).toBe(`eq.${category.id}`);
    const patch = JSON.parse(String(options.body));
    expect(patch).toEqual({ is_active: !stored.is_active });
    return respond(patch.is_active);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(<AdminCategories />));
const button = (name: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === name);
const calls = (method: string) => fake.fetch.mock.calls.filter(([, options]) => options.method === method);
async function click(name: string) {
  const action = button(name);
  expect(action).toBeEnabled();
  await act(async () => action!.click());
}

describe("Classic admin category activation receipt", () => {
  it.each([
    ["aucune ligne", () => new Response(null, { status: 204 })],
    ["mauvaise catégorie", () => Response.json({ id: "qa-other", is_active: false })],
    ["mauvais état", () => Response.json({ id: category.id, is_active: true })],
    ["réponse indisponible", () => Response.json({ message: "Private upstream details" }, { status: 503 })],
  ] as const)("ne confirme pas la désactivation sans reçu exact (%s)", async (_label, response) => {
    respond = response;
    await mount();
    await click("Désactiver");
    expect(fake.toast).toHaveBeenCalledExactlyOnceWith({
      title: "Modification non confirmée",
      description: "Vérifiez l’état actuel de la catégorie avant de réessayer.",
      variant: "destructive",
    });
    expect(calls("PATCH")).toHaveLength(1);
    expect(calls("POST")).toHaveLength(0);
    expect(calls("GET")).toHaveLength(2);
    expect(button("Désactiver")).toBeEnabled();
  });

  it.each([true, false])("vérifie l’état précédent et confirme l’état retourné (%s)", async active => {
    stored.is_active = active;
    await mount();
    await click(active ? "Désactiver" : "Réactiver");
    const [[updateUrl]] = calls("PATCH");
    expect(new URL(updateUrl).searchParams.get("is_active")).toBe(`eq.${active}`);
    expect(new URL(updateUrl).searchParams.get("select")).toBe("id,is_active");
    const [[auditUrl, auditOptions]] = calls("POST");
    expect(new URL(auditUrl).pathname).toBe("/rest/v1/admin_audit_logs");
    expect(JSON.parse(String(auditOptions.body))).toMatchObject({
      action: active ? "category_deactivated" : "category_reactivated", target_id: category.id,
    });
    expect(fake.toast).toHaveBeenCalledExactlyOnceWith({
      title: active ? "Catégorie désactivée" : "Catégorie réactivée",
    });
    expect(button(active ? "Réactiver" : "Désactiver")).toBeEnabled();
  });

  it("ne renvoie pas la mutation lorsqu’un premier clic attend son reçu", async () => {
    let finish!: (response: Response) => void;
    respond = () => new Promise(resolve => { finish = resolve; });
    await mount();
    const action = button("Désactiver")!;
    await act(async () => { action.click(); action.click(); });
    expect(action).toBeDisabled();
    expect(calls("PATCH")).toHaveLength(1);
    expect(calls("POST")).toHaveLength(0);
    await act(async () => finish(new Response(null, { status: 204 })));
    expect(calls("PATCH")).toHaveLength(1);
    expect(calls("POST")).toHaveLength(0);
    expect(button("Désactiver")).toBeEnabled();
  });
});
