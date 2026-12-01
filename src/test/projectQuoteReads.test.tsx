import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectQuotes } from "@/hooks/useProjectQuotes";

const fixture = vi.hoisted(() => ({ viewer: "qa-first", read: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fixture.viewer } }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from(table: string) {
      expect(table).toBe("project_quotes");
      let project = "";
      const query = {
        select: () => query,
        eq: (column: string, value: string) => { expect(column).toBe("project_request_id"); project = value; return query; },
        order: () => query,
        abortSignal: (signal: AbortSignal) => fixture.read(fixture.viewer, project, signal),
      };
      return query;
    },
  },
}));
vi.mock("@/lib/analytics", () => ({ trackBusinessEvent: vi.fn() }));

let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.viewer = "qa-first";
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

function readResult(project: string, ...labels: string[]) {
  return { data: labels.map(label => ({ id: label, project_request_id: project, message: label })), error: null };
}

function ReadSurface({ project }: { project: string }) {
  const { quotes, loading, error, refresh } = useProjectQuotes(project);
  return <>
    <p>{loading ? "Lecture…" : error ?? quotes.map(quote => quote.message).join(", ")}</p>
    <button onClick={() => void refresh()}>Relire</button>
  </>;
}
async function render(project = "project-a") {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <ReadSurface project={project} />
  </QueryClientProvider>));
}
const text = (label: string) => vi.waitFor(() => expect(host).toHaveTextContent(label));

describe("customer quote list scope", () => {
  it("cancels the previous viewer's quote read and does not show its late answer", async () => {
    let finish!: (value: unknown) => void;
    const delayed = new Promise(resolve => { finish = resolve; });
    fixture.read.mockImplementation((viewer: string) => viewer === "qa-first" ? delayed
      : Promise.resolve(readResult("project-a", "Devis du deuxième compte")));
    await render();
    await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(1));
    fixture.viewer = "qa-second";
    await render();
    await text("Devis du deuxième compte");
    const [viewer, project, signal] = fixture.read.mock.calls[0];
    expect([viewer, project, signal.aborted]).toEqual(["qa-first", "project-a", true]);
    await act(async () => finish(readResult("project-a", "Ancien devis du premier compte")));
    expect(host).not.toHaveTextContent("Ancien devis du premier compte");
  });

  it("rejects a quote list for the wrong project and retries the selected project only", async () => {
    fixture.read.mockResolvedValueOnce(readResult("project-b", "Devis d’un autre projet"))
      .mockResolvedValueOnce(readResult("project-a", "Devis du bon projet"));
    await render();
    await text("Impossible de charger les devis.");
    expect(host).not.toHaveTextContent("Devis d’un autre projet");
    await act(async () => host.querySelector("button")!.click());
    await text("Devis du bon projet");
    expect(fixture.read.mock.calls.map(([viewer, project]) => [viewer, project]))
      .toEqual([["qa-first", "project-a"], ["qa-first", "project-a"]]);
  });
});
