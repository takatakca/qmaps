import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useNavigate } from "react-router-dom";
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

function HistoryBack() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Retour simulé du navigateur</button>;
}

async function open(path: string, fetcher?: (input: string, init?: RequestInit) => Promise<Response>, previousPath?: string) {
  const request = vi.fn(fetcher ?? (async () => Response.json({ error: "Connexion requise" }, { status: 401 })));
  vi.stubGlobal("fetch", request);
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={previousPath ? [previousPath, path] : [path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        {previousPath && <HistoryBack />}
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
const link = (href: string) => host.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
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

  it("unlocks a suspended login and confirms the matching session before opening the original favourites", async () => {
    const login = Response.json(account);
    vi.spyOn(login, "json").mockReturnValue(new Promise(() => {}));
    const stalledSession = pendingResponse();
    let session: typeof account | "pending" | null = null;
    const request = await open(ownedFavoritesUrl, async url => {
      if (url === api + "me") {
        if (session === "pending") return stalledSession.response;
        return session ? Response.json(session) : Response.json({}, { status: 401 });
      }
      if (url === api + "accounts/login") return login;
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url === `${api}me/bookmarks?account=${account.id}`) return Response.json([]);
      throw new Error("Unexpected account request");
    });
    await act(async () => {
      type("q-handle", account.handle.toUpperCase());
      type("q-pass", "synthetic-login-password");
    });
    vi.useFakeTimers();
    try {
      await act(async () => { submit(); });
      expect(button("Patientez…")).toBeDisabled();
      await act(async () => { await vi.advanceTimersByTimeAsync(8_001); });
    } finally {
      vi.useRealTimers();
    }

    expect(host.querySelector("form")).toHaveAttribute("aria-busy", "false");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Délai de réponse dépassé");
    expect(request.mock.calls[1][1]?.signal?.aborted).toBe(true);
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", api + "accounts/login"]);

    session = "pending";
    vi.useFakeTimers();
    try {
      await act(async () => button("Vérifier ma connexion")!.click());
      await act(async () => { await vi.advanceTimersByTimeAsync(8_001); });
    } finally {
      vi.useRealTimers();
    }
    expect(request.mock.calls[2][1]?.signal?.aborted).toBe(true);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Délai de réponse dépassé");
    expect(button("Vérifier ma connexion")).toBeEnabled();

    session = { ...account, id: "another-account", handle: "another-handle" };
    await act(async () => button("Vérifier ma connexion")!.click());
    expect(heading()).toHaveTextContent("Connexion par identifiant");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("La connexion à cet identifiant n’a pas été confirmée");
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", api + "accounts/login", api + "me", api + "me"]);
    expect(button("Se connecter")).toBeEnabled();

    session = account;
    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')).toHaveTextContent("Favoris"));
    await vi.waitFor(() => expect(request.mock.calls.map(([url]) => url)).toContain(`${api}me/bookmarks?account=${account.id}`));
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  });

  it("keeps the login form on an explicit rejection of the password", async () => {
    const request = await open(ownedFavoritesUrl, async url => {
      if (url === api + "me") return Response.json({}, { status: 401 });
      if (url === api + "accounts/login") {
        return Response.json({ error: "Identifiant ou mot de passe invalide" }, { status: 401 });
      }
      throw new Error("Unexpected account request");
    });
    await act(async () => {
      type("q-handle", account.handle);
      type("q-pass", "synthetic-wrong-password");
    });
    await act(async () => { submit(); });

    expect(heading()).toHaveTextContent("Connexion par identifiant");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Identifiant ou mot de passe invalide");
    expect(button("Vérifier ma connexion")).toBeUndefined();
    expect(button("Se connecter")).toBeEnabled();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", api + "accounts/login"]);
  });

  it("keeps the first recovery code from being lost through account navigation before acknowledgment", async () => {
    const result = pendingResponse();
    const issuedCode = "N".repeat(43);
    let signedIn = false;
    const request = await open(ownedSignupUrl, async url => {
      if (url === api + "me") return signedIn ? Response.json(account) : Response.json({}, { status: 401 });
      if (url === api + "accounts/register") return result.response;
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url.startsWith(api + "places?")) return Response.json([]);
      throw new Error("Unexpected account request");
    });
    expect(link("/")).not.toBeNull();
    expect(link("/compte/fermeture")).not.toBeNull();
    await act(async () => { type("q-handle", account.handle); type("q-pass", "qa-password-2026"); submit(); });
    const linksWhileSubmitting = [link("/"), link("/compte/fermeture")];

    signedIn = true;
    await act(async () => result.resolve(Response.json({ handle: account.handle, recovery_code: issuedCode }, { status: 201 })));
    expect(host.querySelector("output")).toHaveTextContent(issuedCode);
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", api + "accounts/register"]);
    // On the old portal this existing link reset the registration form and discarded the issued code.
    await act(async () => link("/compte/fermeture")?.click());
    expect(host.querySelector("output")).toHaveTextContent(issuedCode);
    expect(link("/")).toBeNull();
    expect(link("/compte/fermeture")).toBeNull();
    expect(linksWhileSubmitting).toEqual([null, null]);

    await act(async () => button("J’ai enregistré mon code")!.click());
    expect(link("/")).not.toBeNull();
    expect(link("/compte/fermeture")).not.toBeNull();
    await vi.waitFor(() => expect(button("Se déconnecter")).toBeDefined());
    expect(request.mock.calls.filter(([url]) => url === api + "me")).toHaveLength(2);
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(host.querySelector("output")).toBeNull();
  });

  it("does not leave navigation suspended after browser Back changes the entry mode", async () => {
    const request = await open(ownedSignupUrl, async url => {
      if (url === api + "me") return Response.json({}, { status: 401 });
      if (url === api + "accounts/register") return Response.json({ recovery_code: "Q".repeat(43) }, { status: 201 });
      throw new Error("Unexpected account request");
    }, ownedAccountUrl);
    await act(async () => { type("q-handle", account.handle); type("q-pass", "qa-password-2026"); submit(); });
    expect(host.querySelector("output")).not.toBeNull();
    expect(link("/compte/fermeture")).toBeNull();
    await act(async () => button("Retour simulé du navigateur")!.click());
    expect(heading()).toHaveTextContent("Connexion par identifiant");
    expect(host.querySelector("output")).toBeNull();
    expect(link("/compte/fermeture")).not.toBeNull();
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("suspends the closure policy link during recovery, then restores it on return to login", async () => {
    const result = pendingResponse();
    const request = await open("/compte/fermeture", async url => {
      if (url === api + "me") return Response.json({}, { status: 401 });
      if (url === api + "accounts/recover") return result.response;
      throw new Error("Unexpected account request");
    });
    expect(link("/compte")).not.toBeNull();
    expect(link("/account-deletion-policy")).not.toBeNull();
    await act(async () => button("Mot de passe oublié")!.click());
    await act(async () => {
      type("q-handle", account.handle);
      type("q-recovery", "R".repeat(43));
      type("q-pass", "qa-password-2026");
      submit();
    });
    expect(link("/compte")).toBeNull();
    expect(link("/account-deletion-policy")).toBeNull();
    await act(async () => result.resolve(new Response(null, { status: 204 })));
    expect(link("/account-deletion-policy")).toBeNull();
    await act(async () => button("Retour à la connexion")!.click());
    expect(heading()).toHaveTextContent("Connexion par identifiant");
    expect(link("/compte")).not.toBeNull();
    expect(link("/account-deletion-policy")).not.toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", api + "accounts/recover"]);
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
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url === `${api}me/bookmarks?account=${account.id}`) return Response.json([]);
      throw new Error("Unexpected account request");
    });

    await act(async () => button("Mot de passe oublié")!.click());
    await act(async () => {
      type("q-handle", account.handle);
      type("q-recovery", recoveryCode);
      type("q-pass", newPassword);
    });
    vi.useFakeTimers();
    try {
      await act(async () => {
        submit();
        submit();
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(8_001); });
    } finally {
      vi.useRealTimers();
    }
    await act(async () => button("Se connecter")!.click());
    expect(heading()).toHaveTextContent("Récupérer mon compte");
    expect(button("Créer un compte")).toBeDisabled();
    expect(host.querySelector("#q-recovery")).toBeDisabled();
    expect(link("/")).toBeNull();
    expect(link("/compte/fermeture")).toBeNull();
    const posts = request.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe(api + "accounts/recover");
    expect(JSON.parse(String(posts[0][1]?.body))).toEqual({ handle: account.handle, password: newPassword, recovery_code: recoveryCode });

    signedIn = true;
    await act(async () => result.resolve(Response.json({ recovery_code: issuedCode })));
    expect(host.querySelector("output")).toHaveTextContent(issuedCode);
    expect(link("/compte/fermeture")).toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", api + "accounts/recover"]);
    await act(async () => button("J’ai enregistré mon code")!.click());
    await vi.waitFor(() => expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')).toHaveTextContent("Favoris"));
    await vi.waitFor(() => expect(request.mock.calls.map(([url]) => url)).toContain(`${api}me/bookmarks?account=${account.id}`));
    expect(host.querySelector("output")).toBeNull();
    expect(link("/compte/fermeture")).not.toBeNull();
  });

  it.each([
    ["register", () => Response.json({}, { status: 201 })],
    ["register", () => new Response(null, { status: 204 })],
    ["register", () => Response.json({ error: "Réponse de recette expirée" }, { status: 408 })],
    ["recover", () => Response.json({ recovery_code: "wrong-shape" })],
    ["recover", () => new Response("<html>Erreur</html>", { status: 200 })],
    ["recover", () => Response.json({ error: "Réponse de recette expirée" }, { status: 408 })],
  ] as const)("does not complete %s without a valid one-time recovery receipt", async (mode, response) => {
    let authenticated = false;
    const write = api + "accounts/" + mode;
    const request = await open(mode === "register" ? ownedSignupUrl : ownedFavoritesUrl, async url => {
      if (url === api + "me") return authenticated ? Response.json(account) : Response.json({}, { status: 401 });
      if (url === write) {
        authenticated = true;
        return response();
      }
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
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
    expect(link("/compte/fermeture")).toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", write]);
    await act(async () => button("Retour à la connexion")!.click());
    expect(heading()).toHaveTextContent("Connexion par identifiant");
    expect(link("/compte/fermeture")).not.toBeNull();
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
    expect(link("/compte/fermeture")).toBeNull();
    await act(async () => result.resolve(Response.json({ error: "Identifiant indisponible" }, { status: 409 })));
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Identifiant indisponible");
    expect(button("Créer mon compte")).toBeEnabled();
    expect(link("/compte/fermeture")).not.toBeNull();
    await act(async () => button("Mot de passe oublié")!.click());
    expect(heading()).toHaveTextContent("Récupérer mon compte");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(password()).toHaveValue("");
  });
});
