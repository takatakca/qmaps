import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectRequests } from "@/hooks/useProjectRequests";

const fixture = vi.hoisted(() => ({ viewer: "qa-first", loading: false, read: vi.fn(), lookup: vi.fn(), create: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fixture.viewer }, loading: fixture.loading }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from(table: string) {
      expect(table).toBe("project_requests");
      let owner = "";
      let id = "";
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          if (column === "id") id = value;
          else { expect(column).toBe("user_id"); owner = value; }
          return query;
        },
        maybeSingle: () => fixture.lookup(id, owner),
        insert: (row: unknown) => ({ select: () => ({ single: () => fixture.create(row) }) }),
        order: () => query,
        abortSignal: (signal: AbortSignal) => fixture.read(owner, signal),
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
  fixture.loading = false;
  fixture.read.mockReset();
  fixture.lookup.mockReset();
  fixture.create.mockReset();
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

function readResult(owner: string, ...labels: string[]) {
  return { data: labels.map(label => ({ id: label, user_id: owner, title: label })), error: null };
}

function ReadSurface() {
  const { requests, loading, error, refresh, createRequest, readCreatedRequest } = useProjectRequests();
  return <>
    <p>{loading ? "Lecture…" : error ?? requests.map(request => request.title).join(", ")}</p>
    <button onClick={() => void refresh()}>Relire</button>
    <button onClick={() => void createRequest({ title: "Projet de recette" }, "project-fixture")}>Soumettre</button>
    <button onClick={() => void readCreatedRequest("project-fixture")}>Vérifier</button>
  </>;
}
async function render() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <ReadSurface />
  </QueryClientProvider>));
}
const text = (label: string) => vi.waitFor(() => expect(host).toHaveTextContent(label));

describe("customer project list scope", () => {
  it("cancels the previous account's read while authentication changes and ignores a late result", async () => {
    let finish!: (value: unknown) => void;
    const delayed = new Promise(resolve => { finish = resolve; });
    fixture.read.mockImplementation((viewer: string) => viewer === "qa-first" ? delayed
      : Promise.resolve(readResult("qa-second", "Projet du deuxième compte")));
    await render();
    await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(1));

    fixture.loading = true;
    await render();
    const [viewer, signal] = fixture.read.mock.calls[0];
    expect([viewer, signal.aborted]).toEqual(["qa-first", true]);
    expect(fixture.read).toHaveBeenCalledTimes(1);
    await act(async () => finish(readResult("qa-first", "Projet de l’ancien compte")));
    expect(host).not.toHaveTextContent("Projet de l’ancien compte");

    fixture.loading = false;
    fixture.viewer = "qa-second";
    await render();
    await text("Projet du deuxième compte");
    expect(host).not.toHaveTextContent("Projet de l’ancien compte");
  });

  it("rejects a list belonging to another account and retries only the confirmed account", async () => {
    fixture.read.mockResolvedValueOnce(readResult("qa-other", "Projet d’un autre compte"))
      .mockResolvedValueOnce(readResult("qa-first", "Projet du bon compte"));
    await render();
    await text("Impossible de charger vos projets.");
    expect(host).not.toHaveTextContent("Projet d’un autre compte");
    await act(async () => host.querySelector("button")!.click());
    await text("Projet du bon compte");
    expect(fixture.read.mock.calls.map(([viewer]) => viewer)).toEqual(["qa-first", "qa-first"]);
  });
});


it("preserves the client project identifier and verifies it under the same account", async () => {
  fixture.read.mockResolvedValue(readResult("qa-first"));
  fixture.create.mockResolvedValue({ data: null, error: { message: "Réponse perdue" } });
  fixture.lookup.mockResolvedValue({ data: null, error: null });
  await render();
  const button = (caption: string) => [...host.querySelectorAll("button")].find(node => node.textContent === caption)!;
  await act(async () => button("Soumettre").click());
  await act(async () => button("Vérifier").click());
  expect(fixture.create.mock.calls).toEqual([[{ title: "Projet de recette", id: "project-fixture", user_id: "qa-first" }]]);
  expect(fixture.lookup.mock.calls).toEqual([["project-fixture", "qa-first"]]);
});
