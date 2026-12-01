import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProjectDetail from "@/pages/ProjectDetail";

const fixture = vi.hoisted(() => ({
  read: vi.fn(),
  quotes: { quotes: [], loading: false, sendQuoteMessage: vi.fn(), fetchQuoteMessages: vi.fn() },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-customer" }, loading: false }) }));
vi.mock("@/hooks/useProjectQuotes", () => ({ useProjectQuotes: () => fixture.quotes }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from(table: string) {
      expect(table).toBe("project_requests");
      let id = "";
      let signal: AbortSignal | undefined;
      const read = {
        select: () => read,
        eq: (column: string, value: string) => { expect(column).toBe("id"); id = value; return read; },
        abortSignal: (value: AbortSignal) => { signal = value; return read; },
        maybeSingle: () => fixture.read(id, signal),
      };
      return read;
    },
  },
}));

const first = "c6409452-2c8b-475c-98da-57bf934b24d8";
const second = "9f92a867-b4a3-4a85-b643-21cd706a7876";
const data = (id: string, title: string) => ({ id, title, user_id: "qa-customer", urgency: "flexible", status: "open", category_id: null });
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.read.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function mount(id = first) {
  let navigate!: NavigateFunction;
  function Detail() { navigate = useNavigate(); return <ProjectDetail />; }
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/projects/" + id]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/projects/:id" element={<Detail />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>));
  return navigate;
}
const heading = () => host.querySelector("h1");
const retryButton = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Réessayer la lecture du projet");
const shown = (text: string) => vi.waitFor(() => expect(heading()).toHaveTextContent(text));

describe("classic project detail read", () => {
  it("distinguishes a temporary read failure and retries the exact project", async () => {
    fixture.read.mockResolvedValueOnce({ data: null, error: { message: "Temporary failure" } })
      .mockResolvedValueOnce({ data: data(first, "Mon projet de recette"), error: null });
    await mount();
    await shown("Impossible de charger le projet");
    expect(host).not.toHaveTextContent("Projet introuvable");
    expect(retryButton()).toBeEnabled();
    await act(async () => retryButton()!.click());
    await shown("Mon projet de recette");
    expect(fixture.read.mock.calls.map(call => call[0])).toEqual([first, first]);
  });

  it("keeps a successful empty read as not found or not accessible", async () => {
    fixture.read.mockResolvedValue({ data: null, error: null });
    await mount();
    await shown("Projet introuvable");
    expect(retryButton()).toBeUndefined();
  });

  it("cannot replace the next project with a slow response for the previous project", async () => {
    let finish!: (value: unknown) => void;
    const slow = new Promise(resolve => { finish = resolve; });
    fixture.read.mockImplementation((id: string) => id === first ? slow
      : Promise.resolve({ data: data(second, "Deuxième projet de recette"), error: null }));
    const navigate = await mount();
    await act(async () => navigate("/projects/" + second));
    await shown("Deuxième projet de recette");
    await act(async () => finish({ data: data(first, "Premier projet de recette"), error: null }));
    expect(heading()).toHaveTextContent("Deuxième projet de recette");
    expect(fixture.read.mock.calls[0][1]?.aborted).toBe(true);
  });
});
