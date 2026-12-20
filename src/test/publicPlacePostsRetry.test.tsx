import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PublicPlacePosts from "@/components/business/PublicPlacePosts";
import type { BrowserReadCredentials } from "@/lib/browserSession";

let host: HTMLElement;
let root: Root;
const path = (id: string) => "/api/v1/browser/places/" + id + "/posts";
const post = (id: string) => ({ id, title: "Actualité " + id, body: "Message de recette" });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  host.remove();
  vi.unstubAllGlobals();
});

async function open(id: string, credentials: BrowserReadCredentials = "omit") {
  await act(async () => root.render(<PublicPlacePosts id={id} credentials={credentials} />));
}

it("retries only the same public posts read if its response body stops arriving", async () => {
  vi.useFakeTimers();
  const response = Response.json([]);
  vi.spyOn(response, "json").mockReturnValue(new Promise(() => {}));
  const request = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json([post("de recette")]));
  vi.stubGlobal("fetch", request);
  await open("fiche-1");
  await act(async () => vi.advanceTimersByTimeAsync(8_100));
  expect(host).toHaveTextContent("Actualités du commerce indisponibles");
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => host.querySelector("button")!.click());
  expect(host).toHaveTextContent("Actualité de recette");
  expect(request.mock.calls.map(([url, options]) => [url, options.method, options.credentials]))
    .toEqual([[path("fiche-1"), "GET", "omit"], [path("fiche-1"), "GET", "omit"]]);
});

it.each(["failure", "malformed"])("retries only the public posts GET after a %s", async scenario => {
  const request = vi.fn()
    .mockResolvedValueOnce(scenario === "failure"
      ? Response.json({ error: "Indisponible" }, { status: 503 })
      : Response.json({ posts: [] }))
    .mockResolvedValueOnce(Response.json([post("de recette")]));
  vi.stubGlobal("fetch", request);
  await open("fiche-1");
  expect(host).toHaveTextContent("Actualités du commerce indisponibles");
  const retry = host.querySelector("button");
  expect(retry).toHaveTextContent("Réessayer les actualités");
  await act(async () => retry!.click());
  expect(host).toHaveTextContent("Actualité de recette");
  expect(host).not.toHaveTextContent("indisponibles");
  expect(request.mock.calls).toHaveLength(2);
  for (const [url, options] of request.mock.calls) {
    expect(url).toBe(path("fiche-1"));
    expect(options).toMatchObject({ method: "GET", credentials: "omit" });
  }
});

it("aborts an earlier credential scope and ignores its late response", async () => {
  let finish: (result: Response) => void = () => {};
  const request = vi.fn()
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(Response.json([post("nouvelle")]));
  vi.stubGlobal("fetch", request);
  await open("fiche-1", "same-origin");
  await open("fiche-1", "omit");
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finish(Response.json([post("ancienne")])));
  expect(host).toHaveTextContent("Actualité nouvelle");
  expect(host).not.toHaveTextContent("Actualité ancienne");
});
