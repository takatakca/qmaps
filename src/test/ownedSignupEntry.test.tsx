import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { ownedAccountUrl, ownedFavoritesUrl, ownedMerchantUrl, ownedReviewUrl, ownedSignupUrl } from "@/lib/ownedRoutes";

const api = "/api/v1/browser/";
const account = { id: "qa-recovery", handle: "qmaps-qa", roles: ["user"] };
const pendingResponse = () => {
  let resolve!: (value: Response) => void;
  const response = new Promise<Response>(finish => { resolve = finish; });
  return { response, resolve };
};

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function open(path: string, fetcher?: (input: string, init?: RequestInit) => Promise<Response>) {
  const request = vi.fn(fetcher ?? (async () => Response.json({ error: "Connexion requise" }, { status: 401 })));
  vi.stubGlobal("fetch", request);
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <OwnedWorkspace />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me"]);
  return request;
}

const heading = () => host.querySelector("form h2");
const password = () => host.querySelector("#q-pass");
const button = (text: string) => [...host.querySelectorAll("button")]
  .find(element => element.textContent?.trim() === text);
function type(id: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const submit = () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

describe("entry to the owned account", () => {
  it("opens registration by QMAPS identifier without starting a session write", async () => {
    await open(ownedSignupUrl);
    expect(heading()).toHaveTextContent("Créer mon compte");
    expect(host.querySelector('label[for="q-handle"]')).toHaveTextContent("Identifiant QMAPS");
    expect(password()).toHaveAttribute("autocomplete", "new-password");
    expect(host.querySelector('input[type="email"]')).toBeNull();
    expect(host.querySelector("form button[type=submit]")).toHaveTextContent("Créer mon compte");

    await act(async () => button("Se connecter")!.click());
    expect(heading()).toHaveTextContent("Connexion par identifiant");
    expect(password()).toHaveAttribute("autocomplete", "current-password");
    await act(async () => button("Mot de passe oublié")!.click());
    expect(heading()).toHaveTextContent("Récupérer mon compte");
    expect(host.querySelector("#q-recovery")).not.toBeNull();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it.each([
    ownedAccountUrl,
    ownedAccountUrl + "?mode=inconnu",
    ownedMerchantUrl + "&mode=inscription",
    ownedReviewUrl + "&mode=inscription",
    "/console?mode=inscription",
    "/compte/fermeture?mode=inscription",
  ])("keeps identifier login as the default for %s", async path => {
    await open(path);
    expect(heading()).toHaveTextContent("Connexion par identifiant");
    expect(password()).toHaveAttribute("autocomplete", "current-password");
  });

  it("keeps one recovery request in the recovery form until the new code is acknowledged, then opens the original favourites", async () => {
    const result = pendingResponse();
    const recoveryCode = "R".repeat(43);
    const issuedCode = "N".repeat(43);
    const newPassword = "qa-password-2026";
    let signedIn = false;
    const request = await open(ownedFavoritesUrl, async url => {
      if (url === api + "me") return signedIn ? Response.json(account) : Response.json({}, { status: 401 });
      if (url === api + "accounts/recover") return result.response;
      if (url === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url === `${api}me/bookmarks?account=${account.id}`) return Response.json([]);
      throw new Error("Unexpected account request");
    });

    await act(async () => button("Mot de passe oublié")!.click());
    await act(async () => {
      type("q-handle", account.handle);
      type("q-recovery", recoveryCode);
      type("q-pass", newPassword);
    });
    await act(async () => {
      submit();
      submit();
    });
    await act(async () => button("Se connecter")!.click());
    expect(heading()).toHaveTextContent("Récupérer mon compte");
    expect(button("Créer un compte")).toBeDisabled();
    expect(host.querySelector("#q-recovery")).toBeDisabled();
    const posts = request.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe(api + "accounts/recover");
    expect(JSON.parse(String(posts[0][1]?.body))).toEqual({ handle: account.handle, password: newPassword, recovery_code: recoveryCode });

    signedIn = true;
    await act(async () => result.resolve(Response.json({ recovery_code: issuedCode })));
    expect(host.querySelector("output")).toHaveTextContent(issuedCode);
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", api + "accounts/recover"]);
    await act(async () => button("J’ai enregistré mon code")!.click());
    await vi.waitFor(() => expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')).toHaveTextContent("Favoris"));
    await vi.waitFor(() => expect(request.mock.calls.map(([url]) => url)).toContain(`${api}me/bookmarks?account=${account.id}`));
    expect(host.querySelector("output")).toBeNull();
  });

  it.each([
    ["register", () => Response.json({}, { status: 201 })],
    ["register", () => new Response(null, { status: 204 })],
    ["recover", () => Response.json({ recovery_code: "wrong-shape" })],
    ["recover", () => new Response("<html>Erreur</html>", { status: 200 })],
  ] as const)("does not complete %s without a valid one-time recovery receipt", async (mode, response) => {
    let authenticated = false;
    const write = api + "accounts/" + mode;
    const request = await open(mode === "register" ? ownedSignupUrl : ownedFavoritesUrl, async url => {
      if (url === api + "me") return authenticated ? Response.json(account) : Response.json({}, { status: 401 });
      if (url === write) {
        authenticated = true;
        return response();
      }
      if (url === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url === `${api}me/bookmarks?account=${account.id}` || url.startsWith(api + "places?")) return Response.json([]);
      throw new Error("Unexpected account request");
    });
    if (mode === "recover") await act(async () => button("Mot de passe oublié")!.click());
    await act(async () => {
      type("q-handle", account.handle);
      type("q-pass", "synthetic-new-password");
      if (mode === "recover") type("q-recovery", "R".repeat(43));
    });
    await act(async () => { submit(); });
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Le code de récupération n’a pas été reçu");
    expect(host.querySelector("output")).toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", write]);
    await act(async () => button("Retour à la connexion")!.click());
    expect(heading()).toHaveTextContent("Connexion par identifiant");
    expect(host.querySelector("#q-handle")).toHaveValue(account.handle);
    expect(password()).toHaveValue("");
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", write]);
  });

  it("unlocks the signup form and switches again after a server refusal", async () => {
    const result = pendingResponse();
    await open(ownedSignupUrl, async url => {
      if (url === api + "me") return Response.json({}, { status: 401 });
      if (url === api + "accounts/register") return result.response;
      throw new Error("Unexpected account request");
    });
    await act(async () => { type("q-handle", account.handle); type("q-pass", "qa-password-2026"); });
    await act(async () => { submit(); });
    expect(button("Mot de passe oublié")).toBeDisabled();
    expect(password()).toBeDisabled();
    await act(async () => result.resolve(Response.json({ error: "Identifiant indisponible" }, { status: 409 })));
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Identifiant indisponible");
    expect(button("Créer mon compte")).toBeEnabled();
    await act(async () => button("Mot de passe oublié")!.click());
    expect(heading()).toHaveTextContent("Récupérer mon compte");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(password()).toHaveValue("");
  });
});
