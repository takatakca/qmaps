import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminProjects from "@/pages/admin/AdminProjects";

const api = vi.hoisted(() => ({
  from: vi.fn(), select: vi.fn(), order: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/components/admin/AdminLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const qaProject = {
  id: "qa-project", title: "Réparer la toiture", status: "open", city: "Laval",
  urgency: "soon", created_at: "2026-11-28T12:00:00Z", user_id: "qa-client",
};
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.from.mockReturnValue({ select: api.select });
  api.select.mockReturnValue({ order: api.order });
  api.order.mockReturnValue({ limit: api.limit });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(<AdminProjects />));
const retryButton = () => [...host.querySelectorAll("button")].find(el => el.textContent === "Réessayer");
const expectUnavailable = () => {
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les projets.");
  expect(host).not.toHaveTextContent("Aucun projet.");
  expect(retryButton()).toBeEnabled();
};

describe("Classic admin projects read recovery", () => {
  it("shows a confirmed read error rather than an empty queue, and retries only the same list read", async () => {
    api.limit
      .mockResolvedValueOnce({ data: null, error: { message: "Internal example database error" } })
      .mockResolvedValueOnce({ data: [qaProject], error: null });
    await mount();
    expectUnavailable();
    expect(host).not.toHaveTextContent("Internal example database error");

    await act(async () => retryButton()!.click());
    expect(host).toHaveTextContent(qaProject.title);
    expect(host.querySelector('[role="alert"]')).not.toBeInTheDocument();
    expect(api.from.mock.calls).toEqual([["project_requests"], ["project_requests"]]);
    expect(api.select.mock.calls).toEqual(Array(2).fill(["id,title,status,city,urgency,created_at,user_id"]));
    expect(api.order.mock.calls).toEqual(Array(2).fill(["created_at", { ascending: false }]));
    expect(api.limit.mock.calls).toEqual([[100], [100]]);
  });

  it("leaves loading and offers a retry if the query throws", async () => {
    api.limit.mockRejectedValueOnce(new Error("Synthetic unavailable transport"));
    await mount();
    expectUnavailable();
    expect(host.querySelector('[role="status"]')).not.toBeInTheDocument();
    expect(host).not.toHaveTextContent("Synthetic unavailable transport");
  });

  it("keeps the actual empty list distinct from unavailable data", async () => {
    api.limit.mockResolvedValueOnce({ data: [], error: null });
    await mount();
    expect(host).toHaveTextContent("Aucun projet.");
    expect(host.querySelector('[role="alert"]')).not.toBeInTheDocument();
    expect(retryButton()).toBeUndefined();
  });

  it("does not let a superseded read replace the newer list with an error", async () => {
    let finishEarlier!: (result: { data: null; error: { message: string } }) => void;
    api.limit
      .mockReturnValueOnce(new Promise(resolve => { finishEarlier = resolve; }))
      .mockResolvedValueOnce({ data: [qaProject], error: null });
    await act(async () => root.render(<StrictMode><AdminProjects /></StrictMode>));
    expect(host).toHaveTextContent(qaProject.title);
    await act(async () => finishEarlier({ data: null, error: { message: "Old read" } }));
    expect(host).toHaveTextContent(qaProject.title);
    expect(host.querySelector('[role="alert"]')).not.toBeInTheDocument();
  });
});
