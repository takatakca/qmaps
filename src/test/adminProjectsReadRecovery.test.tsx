import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminProjects from "@/pages/admin/AdminProjects";

const { transport, auth } = vi.hoisted(() => ({
  transport: vi.fn(),
  auth: { id: "451b0001-0000-4000-8000-000000000001" },
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://classic.example.test", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: transport },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: auth.id }, loading: false }) }));
vi.mock("@/components/admin/AdminLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const timestamp = "2026-11-28T12:00:00.123456+00:00";
const qaProject = {
  id: "a9bf0001-0000-4000-8000-000000000001", title: "Réparer la toiture", status: "open", city: "Laval",
  urgency: "soon", created_at: timestamp, user_id: "451b0001-0000-4000-8000-000000000002",
};
const projectsWithTiedDates = Array.from({ length: 101 }, (_, index) => ({
  ...qaProject,
  id: `a9bf0001-0000-4000-8000-${String(101 - index).padStart(12, "0")}`,
  title: `Projet numéro ${index + 1}.`,
}));
const boundary = projectsWithTiedDates[99];
const pageFilter = `(created_at.lt.${timestamp},and(created_at.eq.${timestamp},id.lt.${boundary.id}))`;
const readFailure = (message = "Internal example database error") => Response.json({ message }, { status: 503 });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  transport.mockReset();
  auth.id = "451b0001-0000-4000-8000-000000000001";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(<AdminProjects />));
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());
const expectUnavailable = () => {
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les projets.");
  expect(host).not.toHaveTextContent("Aucun projet.");
  expect(button("Réessayer")).toBeEnabled();
};

function requestAt(index: number) {
  const [address, init] = transport.mock.calls[index];
  expect(init?.method).toBe("GET");
  const url = new URL(address);
  expect(url.pathname).toBe("/rest/v1/project_requests");
  expect(url.searchParams.get("select")).toBe("id,title,status,city,urgency,created_at,user_id");
  expect(url.searchParams.get("order")).toBe("created_at.desc,id.desc");
  expect(url.searchParams.get("limit")).toBe("101");
  return { url, signal: (init as RequestInit).signal };
}

describe("Classic admin projects read recovery", () => {
  it("shows a confirmed read error rather than an empty queue, and retries only the same list read", async () => {
    transport.mockResolvedValueOnce(readFailure()).mockResolvedValueOnce(Response.json([qaProject]));
    await mount();
    expectUnavailable();
    expect(host).not.toHaveTextContent("Internal example database error");

    await click("Réessayer");
    expect(host).toHaveTextContent(qaProject.title);
    expect(host.querySelector('[role="alert"]')).not.toBeInTheDocument();
    expect(transport).toHaveBeenCalledTimes(2);
    expect(requestAt(0).url.href).toBe(requestAt(1).url.href);
  });

  it("leaves loading and offers a retry if the query throws", async () => {
    transport.mockRejectedValueOnce(new Error("Synthetic unavailable transport"));
    await mount();
    expectUnavailable();
    expect(host.querySelector('[role="status"]')).not.toBeInTheDocument();
    expect(host).not.toHaveTextContent("Synthetic unavailable transport");
  });

  it("keeps the actual empty list distinct from unavailable data", async () => {
    transport.mockResolvedValueOnce(Response.json([]));
    await mount();
    expect(host).toHaveTextContent("Aucun projet.");
    expect(host.querySelector('[role="alert"]')).not.toBeInTheDocument();
    expect(button("Réessayer")).toBeUndefined();
    expect(button("Projets plus anciens")).toBeUndefined();
  });

  it("does not let a superseded read replace the newer list with an error", async () => {
    let finishEarlier!: (response: Response) => void;
    const earlier = new Promise(resolve => { finishEarlier = resolve; });
    transport.mockImplementation(async (_address: string, init: RequestInit) =>
      init.signal?.aborted ? earlier : Response.json([qaProject]));
    await act(async () => root.render(<StrictMode><AdminProjects /></StrictMode>));
    expect(host).toHaveTextContent(qaProject.title);
    await act(async () => finishEarlier(readFailure("Old read")));
    expect(host).toHaveTextContent(qaProject.title);
    expect(host.querySelector('[role="alert"]')).not.toBeInTheDocument();
  });

  it("reaches a project beyond the first 100 when dates tie and returns to the recent page", async () => {
    transport.mockImplementation(async (address: string) => {
      const query = new URL(address).searchParams;
      const filter = query.get("or");
      const rows = filter === pageFilter
        ? projectsWithTiedDates.filter(project => project.id < boundary.id)
        : projectsWithTiedDates;
      return Response.json(rows.slice(0, Number(query.get("limit"))));
    });

    await mount();
    expect(host).toHaveTextContent(boundary.title);
    expect(host).not.toHaveTextContent(projectsWithTiedDates[100].title);
    expect(button("Projets plus anciens")).toBeEnabled();
    await click("Projets plus anciens");
    expect(host).toHaveTextContent(projectsWithTiedDates[100].title);
    expect(host).not.toHaveTextContent(boundary.title);
    expect(button("Projets plus anciens")).toBeDisabled();
    expect(requestAt(1).url.searchParams.get("or")).toBe(pageFilter);

    await click("Projets plus récents");
    expect(host).toHaveTextContent(boundary.title);
    expect(requestAt(2).url.href).toBe(requestAt(0).url.href);
  });

  it("retries an unavailable older page with the same boundary", async () => {
    transport.mockResolvedValueOnce(Response.json(projectsWithTiedDates))
      .mockResolvedValueOnce(readFailure())
      .mockResolvedValueOnce(Response.json([projectsWithTiedDates[100]]));
    await mount();
    await click("Projets plus anciens");
    expectUnavailable();
    expect(host).toHaveTextContent("Page 2");
    expect(button("Projets plus récents")).toBeEnabled();

    await click("Réessayer");
    expect(host).toHaveTextContent(projectsWithTiedDates[100].title);
    expect(requestAt(1).url.href).toBe(requestAt(2).url.href);
    expect(requestAt(2).url.searchParams.get("or")).toBe(pageFilter);
  });

  it("restarts at the first page after an administrator change and discards the earlier read", async () => {
    let finishEarlier!: (response: Response) => void;
    transport.mockResolvedValueOnce(Response.json(projectsWithTiedDates))
      .mockReturnValueOnce(new Promise(resolve => { finishEarlier = resolve; }))
      .mockResolvedValueOnce(Response.json([qaProject]));
    await mount();
    await click("Projets plus anciens");
    expect(host).toHaveTextContent("Page 2");

    auth.id = "451b0001-0000-4000-8000-000000000003";
    await mount();
    expect(host).toHaveTextContent(qaProject.title);
    expect(requestAt(1).signal?.aborted).toBe(true);
    expect(requestAt(2).url.searchParams.has("or")).toBe(false);
    await act(async () => finishEarlier(Response.json([projectsWithTiedDates[100]])));
    expect(host).not.toHaveTextContent(projectsWithTiedDates[100].title);
    expect(host).toHaveTextContent(qaProject.title);
  });
});
