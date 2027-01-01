import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { ownedListingManageUrl } from "@/lib/ownedRoutes";

vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));
// The independent billing read can race publication recovery after the workspace mounts.
vi.mock("@/components/account/OwnedSubscriptionStatus", () => ({ default: () => null }));
const api = "/api/v1/browser/";
const owner = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "qa-owner", roles: ["user"] };
const place = { id: "1944a6d1-a00d-49b9-84b0-c480074e3f26", name: "Commerce de recette", city: "Montréal" };
const otherPlace = { id: "a2a3ae0f-80fa-44b3-ad30-4bc96ab23c29", name: "Deuxième commerce de recette", city: "Québec" };
const otherOwner = { ...owner, id: "280cd2cc-aec0-4efa-a18c-083d6b6f5bba" };
const draft = { title: "Annonce de recette", body: "Nous avons un nouvel horaire." };
const legacyId = "44ec79c7-11f9-402f-9236-2d50cbf4afaf";
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
type Submission = typeof draft & { requestId: string };
const fullDraft = { ...draft, requestId: expect.stringMatching(uuid) };

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  sessionStorage.clear();
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  sessionStorage.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function open(publish: (draft: Submission) => Response | Promise<Response>, account = owner, selected = place,
  readPosts: (id: string) => Response | Promise<Response> = () => Response.json([]),
  readAccount: () => Response | Promise<Response> = () => Response.json(account),
  withdrawal?: { available: boolean; respond: (post: string, method: string) => Response | Promise<Response> },
  editor?: { available: boolean; respond: (post: string, method: string, body: unknown) => Response | Promise<Response> },
  catalogue?: () => Response | Promise<Response> | undefined) {
  const send = vi.fn(publish);
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if (url === api + "me") return readAccount();
    if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (url === api + "me/places?account=" + account.id) return catalogue?.() ?? Response.json([
      { ...place, owner_post_withdrawal_available: withdrawal?.available, owner_post_edit_available: editor?.available }, otherPlace,
    ]);
    if (url.endsWith("/guest-settings")) return Response.json({ waitlist: false });
    if (url.endsWith("/profile?account=" + account.id)) return Response.json({ id: selected.id, name: selected.name, description: null });
    if (url.endsWith("/posts") && options.method === "GET") return readPosts(url.split("/").at(-2)!);
    const postsPath = api + "places/" + selected.id + "/posts";
    if (editor && url.startsWith(postsPath + "/") && url.endsWith("/content?account=" + account.id)) {
      return editor.respond(url.slice(postsPath.length + 1).split("/")[0], options.method!,
        options.body ? JSON.parse(String(options.body)) : undefined);
    }
    if (withdrawal && url.startsWith(postsPath + "/") && url.endsWith("?account=" + account.id)) {
      return withdrawal.respond(url.slice(postsPath.length + 1).split("?")[0], options.method!);
    }
    if ((url === postsPath || url === postsPath + "?account=" + account.id) && options.method === "POST")
      return send(JSON.parse(String(options.body)));
    throw new Error("Unexpected merchant request: " + url);
  });
  vi.stubGlobal("fetch", request);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[ownedListingManageUrl(selected.id)]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host).toHaveTextContent("Nouvelle actualité"));
  const title = host.querySelector<HTMLInputElement>("#post-title")!;
  const body = host.querySelector<HTMLTextAreaElement>("#post-body")!;
  const form = title?.form ?? button("Vérifier ma connexion")!.form!;
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  return { send, title, body, form, submit, request };
}

function restart() {
  act(() => root.unmount());
  cache.clear();
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function button(label: string) {
  return [...host.querySelectorAll("button")].find(element => element.textContent === label);
}

async function click(label: string) {
  const control = button(label);
  expect(control, label).toBeEnabled();
  await act(async () => control!.click());
}

const accepted = () => Response.json({ id: legacyId, title: draft.title }, { status: 201 });
const storedPost = { id: legacyId, ...draft };
const otherPost = { id: "47017b82-bb0f-42cb-b019-681c32dc8834", title: "Autre actualité", body: draft.body };
const withdrawalReceipt = (status: "withdrawn" | "published", id = legacyId, placeId = place.id) => Response.json({ status, id, placeId });

const unavailable = (code?: string, status = 503) => Response.json({ error: "Indisponible", code }, { status });
const missing = () => Response.json({ error: "Introuvable" }, { status: 404 });

function catalogueAfterMissingPost(step: string) {
  let absent = false, checks = 0;
  let release!: () => void;
  return {
    notFound() {
      absent = true;
      return missing();
    },
    read() {
      if (!absent) return;
      if (++checks === 1 && step === "panne du catalogue") return unavailable();
      if (step === "actualité seule") return;
      if (checks > 1) return Response.json([]);
      return new Promise<Response>(resolve => { release = () => resolve(Response.json([])); });
    },
    async verify(retry: string) {
      await vi.waitFor(() => expect(checks).toBe(1));
      if (step === "panne du catalogue") {
        await vi.waitFor(() => expect(button("Revérifier mes droits")).toBeEnabled());
        await click("Revérifier mes droits");
        expect(checks).toBe(2);
      } else if (step !== "actualité seule") await act(async () => release());
      if (step === "actualité seule") {
        expect(host).toHaveTextContent("Modifier ma fiche");
        expect(button(retry)).toBeEnabled();
      } else {
        await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer."));
        expect(host).not.toHaveTextContent("Modifier ma fiche");
      }
    },
  };
}

describe("editing a published bulletin exactly", () => {
  const original = { title: "Titre relu", body: "Texte exact déjà public avant la correction." };
  const revised = { title: "Titre corrigé", body: "Texte corrigé de la même actualité." };
  const competing = { title: "Titre de l’autre onglet", body: "Une autre version a été enregistrée." };
  const exact = (fields: typeof original) => Response.json({ id: legacyId, placeId: place.id, ...fields });
  const controls = () => host.querySelector<HTMLFormElement>('form[aria-label="Modifier l’actualité"]')!;

  async function editFields(fields = revised) {
    await click("Modifier l’actualité");
    await vi.waitFor(() => expect(controls()?.querySelector('input[name="title"]')).toHaveValue(original.title));
    const title = controls().querySelector<HTMLInputElement>('input[name="title"]')!;
    const body = controls().querySelector<HTMLTextAreaElement>('textarea[name="body"]')!;
    expect(body).toHaveValue(original.body);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, fields.title);
      title.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(body, fields.body);
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return controls();
  }

  it("conserve la correction si son enregistrement n’a pas commencé et attend une nouvelle validation", async () => {
    let writes = 0;
    const respond = vi.fn((_post: string, method: string, _payload: unknown) =>
      method === "GET" ? exact(original) : ++writes === 1 ? unavailable("post_edit_not_attempted") : exact(revised));
    await open(accepted, owner, place, () => Response.json([storedPost, otherPost]), undefined,
      undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    const form = await editFields();
    await click("Enregistrer l’actualité");
    const put = [legacyId, "PUT", { ...revised, expected: original }];
    expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined], put]);
    expect(host).toHaveTextContent("L’actualité n’a pas été modifiée. Votre saisie est conservée.");
    expect(form.querySelector("input")).toHaveValue(revised.title);
    expect(form.querySelector("textarea")).toHaveValue(revised.body);
    expect(form.querySelector("input")).toBeEnabled();
    expect(form.querySelector("textarea")).toBeEnabled();
    expect(button("Retirer l’actualité")).toBeUndefined();
    await click("Enregistrer l’actualité");
    expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined], put, put]);
    expect(host).toHaveTextContent("Actualité mise à jour.");
    expect(host).toHaveTextContent(otherPost.title);
  });

  it.each([[503, undefined], [503, "post_withdrawal_not_attempted"], [500, "post_edit_not_attempted"]] as const)(
    "garde une correction incertaine après %s et %s, même si le GET renvoie le code de refus du PUT", async (status, code) => {
      let sent = false;
      const respond = vi.fn((_post: string, method: string) => {
        if (method === "GET") return sent ? unavailable("post_edit_not_attempted") : exact(original);
        sent = true;
        return unavailable(code, status);
      });
      await open(accepted, owner, place, () => Response.json([storedPost]), undefined, undefined, { available: true, respond });
      await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
      await editFields();
      await click("Enregistrer l’actualité");
      expect(respond.mock.calls.map(call => call[1])).toEqual(["GET", "PUT", "GET"]);
      expect(button("Enregistrer l’actualité")).toBeDisabled();
      expect(button("Vérifier l’actualité")).toBeEnabled();
    },
  );

  it.each(["lecture", "modification", "relecture", "panne du catalogue", "actualité seule"])(
    "revérifie la gestion après un 404 de l’éditeur sans rejouer la modification (%s)", async step => {
      let sent = false;
      const catalogue = catalogueAfterMissingPost(step);
      const respond = vi.fn((_post: string, method: string) => {
        if (method === "GET" && !sent && step !== "lecture") return exact(original);
        if (method === "PUT" && step === "relecture") { sent = true; return unavailable(); }
        return catalogue.notFound();
      });
      await open(accepted, owner, place, () => Response.json([storedPost]), undefined, undefined, { available: true, respond }, catalogue.read);
      await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
      if (step === "lecture") await click("Modifier l’actualité");
      else {
        await editFields();
        await click("Enregistrer l’actualité");
      }
      await catalogue.verify("Vérifier l’actualité");
      expect(respond.mock.calls.map(call => call[1])).toEqual(
        step === "lecture" ? ["GET"] : step === "relecture" ? ["GET", "PUT", "GET"] : ["GET", "PUT"]);
    },
  );

  const unicodeLimit = { title: "🌱".repeat(100), body: "🌱".repeat(2000) };

  it("accepts the exact Unicode length limits in both fields of a published bulletin", async () => {
    const respond = vi.fn((_post: string, method: string, _payload: unknown) =>
      exact(method === "GET" ? original : unicodeLimit));
    await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...original }]), undefined,
      undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    const form = await editFields(unicodeLimit);
    await click("Enregistrer l’actualité");
    expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined],
      [legacyId, "PUT", { ...unicodeLimit, expected: original }]]);
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité mise à jour"));
    expect(form.querySelector('input[name="title"]')).not.toHaveAttribute("maxlength");
    expect(form.querySelector('textarea[name="body"]')).not.toHaveAttribute("maxlength");
  });

  it.each(["title", "body"] as const)("rejects one code point beyond the %s limit before sending", async field => {
    const respond = vi.fn((_post: string, _method: string, _payload: unknown) => exact(original));
    await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...original }]), undefined,
      undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    await editFields({ ...unicodeLimit, [field]: unicodeLimit[field] + "🌱" });
    await click("Enregistrer l’actualité");
    expect(host).toHaveTextContent("Vérifiez le titre et le texte de l’actualité.");
    expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined]]);
  });

  it.each(["direct", "lost after commit"])("keeps the same public bulletin after confirmation (%s)", async mode => {
    let stored = original;
    const respond = vi.fn((_post: string, method: string, _payload: unknown) => {
      if (method === "GET") return exact(stored);
      stored = revised;
      return mode === "direct" ? exact(stored) : Response.json({ error: "Réponse hors délai" }, { status: 408 });
    });
    const workspace = await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...stored }, otherPost]), undefined,
      undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    const form = await editFields();
    expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined]]);
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité mise à jour"));
    expect(host).toHaveTextContent(otherPost.title);
    await vi.waitFor(() => expect(host.querySelector('h3.font-bold')).toHaveTextContent(revised.title));
    expect(respond.mock.calls).toEqual([
      [legacyId, "GET", undefined], [legacyId, "PUT", { ...revised, expected: original }],
      ...(mode === "direct" ? [] : [[legacyId, "GET", undefined]]),
    ]);
    expect(workspace.send).not.toHaveBeenCalled();
  });

  it("retries the exact revision after a stalled bulletin request", async () => {
    let finishLate: ((response: Response) => void) | undefined;
    const read = vi.fn(async () => exact(original)).mockImplementationOnce(() =>
      new Promise<Response>(resolve => { finishLate = resolve; }));
    const respond = vi.fn((_post: string, method: string, _payload: unknown) => {
      expect(method).toBe("GET");
      return read();
    });
    const workspace = await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...original }, otherPost]),
      undefined, undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    vi.useFakeTimers();
    try {
      await click("Modifier l’actualité");
      expect(host).toHaveTextContent("Lecture de l’actualité…");
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(button("Réessayer la lecture de l’actualité")).toBeEnabled();
      expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined]]);
      await click("Réessayer la lecture de l’actualité");
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(controls()?.querySelector('input[name="title"]')).toHaveValue(original.title);
      await act(async () => {
        finishLate?.(exact(competing));
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(controls()?.querySelector('input[name="title"]')).toHaveValue(original.title);
      expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined], [legacyId, "GET", undefined]]);
      expect(workspace.send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("confirms a recorded edit by readback after a stalled bulletin request", async () => {
    let stored = original;
    let finishLate: ((response: Response) => void) | undefined;
    const respond = vi.fn((_post: string, method: string, _payload: unknown) => {
      if (method === "GET") return exact(stored);
      stored = revised;
      return new Promise<Response>(resolve => { finishLate = resolve; });
    });
    const workspace = await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...stored }, otherPost]),
      undefined, undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    await editFields();
    vi.useFakeTimers();
    try {
      await click("Enregistrer l’actualité");
      expect(host).toHaveTextContent("Enregistrement…");
      expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined], [legacyId, "PUT", { ...revised, expected: original }]]);
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(host).toHaveTextContent("Actualité mise à jour");
      await act(async () => finishLate?.(exact(competing)));
      expect(controls()?.querySelector('input[name="title"]')).toHaveValue(revised.title);
      expect(respond.mock.calls).toEqual([
        [legacyId, "GET", undefined], [legacyId, "PUT", { ...revised, expected: original }], [legacyId, "GET", undefined],
      ]);
      expect(workspace.send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows manual readback of the edit after a stalled bulletin request", async () => {
    let finishLate: ((response: Response) => void) | undefined;
    const read = vi.fn<() => Response | Promise<Response>>(() => exact(revised))
      .mockReturnValueOnce(exact(original))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finishLate = resolve; }));
    const respond = vi.fn((_post: string, method: string, _payload: unknown) => method === "GET" ? read()
      : Response.json({ error: "Réponse perdue" }, { status: 503 }));
    const workspace = await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...original }, otherPost]),
      undefined, undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    await editFields();
    vi.useFakeTimers();
    try {
      await click("Enregistrer l’actualité");
      expect(host).toHaveTextContent("Vérification de l’actualité…");
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(button("Vérifier l’actualité")).toBeEnabled();
      expect(controls()?.querySelector('input[name="title"]')).toHaveValue(revised.title);
      const firstAttempt = [
        [legacyId, "GET", undefined], [legacyId, "PUT", { ...revised, expected: original }], [legacyId, "GET", undefined],
      ];
      expect(respond.mock.calls).toEqual(firstAttempt);
      await click("Vérifier l’actualité");
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(host).toHaveTextContent("Actualité mise à jour");
      await act(async () => finishLate?.(exact(competing)));
      expect(controls()?.querySelector('input[name="title"]')).toHaveValue(revised.title);
      expect(respond.mock.calls).toEqual([...firstAttempt, [legacyId, "GET", undefined]]);
      expect(workspace.send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["\n  Texte hérité\r\navec marges  ", ""])("conserve le corps hérité lors d’une correction de titre (%j)", async body => {
    const baseline = { ...original, body };
    let stored = baseline;
    const respond = vi.fn((_post: string, method: string, payload: unknown) => {
      if (method === "GET") return exact(stored);
      expect(payload).toEqual({ title: revised.title, body, expected: baseline });
      stored = { title: revised.title, body };
      return exact(stored);
    });
    await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...stored }]), undefined,
      undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    await click("Modifier l’actualité");
    await vi.waitFor(() => expect(controls()?.querySelector('input[name="title"]')).toHaveValue(original.title));
    const title = controls().querySelector<HTMLInputElement>('input[name="title"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, " " + revised.title + " ");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Enregistrer l’actualité");
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité mise à jour"));
    expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined],
      [legacyId, "PUT", { title: revised.title, body, expected: baseline }]]);
  });

  it("accepte le titre Classic exact même si le champ de formulaire omet ses retours à la ligne", async () => {
    const baseline = { ...original, title: "\n" };
    let stored = baseline;
    const respond = vi.fn((_post: string, method: string, payload: unknown) => {
      if (method === "GET") return exact(stored);
      expect(payload).toEqual({ title: baseline.title, body: revised.body, expected: baseline });
      stored = { title: baseline.title, body: revised.body };
      return exact(stored);
    });
    await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...stored }]), undefined,
      undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    await click("Modifier l’actualité");
    await vi.waitFor(() => expect(controls()?.querySelector('input[name="title"]')).toHaveValue(""));
    const body = controls().querySelector<HTMLTextAreaElement>('textarea[name="body"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(body, revised.body);
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Enregistrer l’actualité");
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité mise à jour"));
    expect(respond.mock.calls).toEqual([[legacyId, "GET", undefined],
      [legacyId, "PUT", { title: baseline.title, body: revised.body, expected: baseline }]]);
  });

  it("protects a concurrent edit and keeps the local draft for explicit comparison", async () => {
    let saved = false;
    const respond = vi.fn((_post: string, method: string, _payload: unknown) => {
      if (method === "GET") return exact(saved ? competing : original);
      saved = true;
      return Response.json({ error: "L’actualité a changé depuis sa lecture" }, { status: 409 });
    });
    await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...original }, otherPost]), undefined,
      undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Modifier l’actualité")).toBeEnabled());
    await editFields();
    await click("Enregistrer l’actualité");
    await vi.waitFor(() => expect(host).toHaveTextContent(competing.title));
    expect(controls().querySelector('input[name="title"]')).toHaveValue(revised.title);
    expect(host).not.toHaveTextContent("Actualité mise à jour");
    expect(respond.mock.calls.map(([,method]) => method)).toEqual(["GET", "PUT", "GET"]);
    expect(button("Enregistrer l’actualité")).toBeDisabled();
  });

  it("does not request an edit receipt with the older API", async () => {
    const respond = vi.fn(() => exact(original));
    await open(accepted, owner, place, () => Response.json([{ id: legacyId, ...original }]), undefined,
      undefined, { available: false, respond });
    await vi.waitFor(() => expect(host).toHaveTextContent(original.title));
    expect(button("Modifier l’actualité")).toBeUndefined();
    expect(respond).not.toHaveBeenCalled();
  });
});

describe("withdrawing an exact publication", () => {
  it.each(["annuler", "confirmer"])("rétablit la confirmation du retrait non tenté sans relecture (%s)", async choice => {
    let attempts = 0;
    const respond = vi.fn(() => ++attempts === 1 ? unavailable("post_withdrawal_not_attempted") : withdrawalReceipt("withdrawn"));
    await open(accepted, owner, place, () => Response.json(attempts < 2 ? [storedPost, otherPost] : [otherPost]), undefined,
      { available: true, respond });
    await vi.waitFor(() => expect(button("Retirer l’actualité")).toBeEnabled());
    expect(button("Modifier l’actualité")).toBeUndefined();
    await click("Retirer l’actualité");
    await click("Confirmer le retrait");
    expect(respond.mock.calls).toEqual([[legacyId, "DELETE"]]);
    const panel = host.querySelector('[aria-label="Confirmation du retrait"]');
    expect(panel).toHaveTextContent("Le retrait n’a pas commencé.");
    expect(panel).toHaveTextContent(storedPost.title);
    expect(button("Vérifier le retrait")).toBeUndefined();
    if (choice === "annuler") {
      await click("Annuler");
      expect(button("Retirer l’actualité")).toBeEnabled();
      expect(host).toHaveTextContent(storedPost.title);
      expect(respond).toHaveBeenCalledTimes(1);
    } else {
      await click("Confirmer le retrait");
      expect(respond.mock.calls).toEqual([[legacyId, "DELETE"], [legacyId, "DELETE"]]);
      await vi.waitFor(() => expect(host).toHaveTextContent("Actualité retirée"));
      expect(host).not.toHaveTextContent(storedPost.title);
    }
    expect(host).toHaveTextContent(otherPost.title);
    expect(host).not.toHaveTextContent("Le retrait n’a pas commencé.");
  });

  it.each([[503, undefined], [503, "post_edit_not_attempted"], [500, "post_withdrawal_not_attempted"]] as const)(
    "garde un retrait incertain après %s et %s, même si le GET renvoie le code de refus du DELETE", async (status, code) => {
      const respond = vi.fn((_post: string, method: string) => method === "DELETE"
        ? unavailable(code, status) : unavailable("post_withdrawal_not_attempted"));
      await open(accepted, owner, place, () => Response.json([storedPost]), undefined, { available: true, respond });
      await vi.waitFor(() => expect(button("Retirer l’actualité")).toBeEnabled());
      await click("Retirer l’actualité");
      await click("Confirmer le retrait");
      expect(respond.mock.calls).toEqual([[legacyId, "DELETE"], [legacyId, "GET"]]);
      expect(button("Confirmer le retrait")).toBeUndefined();
      expect(button("Vérifier le retrait")).toBeEnabled();
    },
  );

  it.each(["retrait", "relecture", "panne du catalogue", "actualité seule"])(
    "revérifie la gestion après un 404 du retrait sans renvoyer la demande (%s)", async step => {
      const catalogue = catalogueAfterMissingPost(step);
      const respond = vi.fn((_post: string, method: string) => {
        if (method === "DELETE" && step === "relecture") return unavailable();
        return catalogue.notFound();
      });
      await open(accepted, owner, place, () => Response.json([storedPost]), undefined, { available: true, respond }, undefined, catalogue.read);
      await vi.waitFor(() => expect(button("Retirer l’actualité")).toBeEnabled());
      await click("Retirer l’actualité");
      await click("Confirmer le retrait");
      await catalogue.verify("Vérifier le retrait");
      expect(host).not.toHaveTextContent("Actualité retirée");
      expect(respond.mock.calls.map(call => call[1])).toEqual(step === "relecture" ? ["DELETE", "GET"] : ["DELETE"]);
    },
  );

  it.each([404, 503])("n’affiche pas le refus tardif %s sur la fiche suivante", async status => {
    let finish!: (reply: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const respond = vi.fn(() => pending);
    const catalogue = vi.fn(() => undefined);
    await open(accepted, owner, place, id => Response.json(id === place.id ? [storedPost] : []), undefined,
      { available: true, respond }, undefined, catalogue);
    await vi.waitFor(() => expect(button("Retirer l’actualité")).toBeEnabled());
    await click("Retirer l’actualité");
    await click("Confirmer le retrait");
    await click("Retour aux fiches");
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(otherPlace.name))!.click());
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(otherPlace.name));
    catalogue.mockClear();
    await act(async () => finish(status === 404 ? missing() : unavailable("post_withdrawal_not_attempted")));
    expect(catalogue).not.toHaveBeenCalled();
    expect(respond.mock.calls).toEqual([[legacyId, "DELETE"]]);
    expect(button("Confirmer le retrait")).toBeUndefined();
    expect(host).not.toHaveTextContent("Le retrait n’a pas commencé.");
  });

  it("sends nothing before explicit confirmation and withdraws only the selected bulletin, once", async () => {
    let committed = false;
    const respond = vi.fn(() => {
      committed = true;
      return withdrawalReceipt("withdrawn");
    });
    const workspace = await open(accepted, owner, place, () => Response.json(committed ? [otherPost] : [storedPost, otherPost]), undefined,
      { available: true, respond });
    await vi.waitFor(() => expect(button("Retirer l’actualité")).toBeEnabled());
    await click("Retirer l’actualité");
    expect(respond).not.toHaveBeenCalled();
    const confirm = button("Confirmer le retrait")!;
    await act(async () => { confirm.click(); confirm.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité retirée"));
    expect(host).not.toHaveTextContent(draft.title);
    expect(host).toHaveTextContent(otherPost.title);
    expect(respond.mock.calls).toEqual([[legacyId, "DELETE"]]);
    expect(workspace.send).not.toHaveBeenCalled();
  });

  it.each(["timeout", "wrong place", "missing receipt"])("never confirms the wrong receipt or replays a write (%s)", async failure => {
    let reads = 0;
    let committed = false;
    const respond = vi.fn((_id: string, method: string) => {
      if (method === "DELETE") {
        if (failure === "wrong place") return withdrawalReceipt("withdrawn", legacyId, otherPlace.id);
        if (failure === "missing receipt") return new Response(null, { status: 204 });
        return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      }
      if (++reads === 1) return Response.json({ error: "Réponse non disponible" }, { status: 404 });
      committed = true;
      return withdrawalReceipt("withdrawn");
    });
    await open(accepted, owner, place, () => Response.json(committed ? [] : [storedPost]), undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Retirer l’actualité")).toBeEnabled());
    await click("Retirer l’actualité");
    await click("Confirmer le retrait");
    await vi.waitFor(() => expect(button("Vérifier le retrait")).toBeEnabled());
    expect(host).not.toHaveTextContent("Actualité retirée");
    expect(host).toHaveTextContent(draft.title);
    await click("Vérifier le retrait");
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité retirée"));
    expect(respond.mock.calls).toEqual([[legacyId, "DELETE"], [legacyId, "GET"], [legacyId, "GET"]]);
  });

  it("keeps the legacy feed and never requests a withdrawal on an unsupported API", async () => {
    const respond = vi.fn(() => withdrawalReceipt("published"));
    await open(accepted, owner, place, () => Response.json([storedPost]), undefined, { available: false, respond });
    await vi.waitFor(() => expect(host).toHaveTextContent(draft.title));
    expect(button("Retirer l’actualité")).toBeUndefined();
    expect(respond).not.toHaveBeenCalled();
  });

  it("requires another explicit confirmation when an exact reread says the bulletin remains published", async () => {
    let withdrawn = false;
    let attempts = 0;
    const respond = vi.fn((_id: string, method: string) => {
      if (method === "GET") return withdrawalReceipt("published");
      if (++attempts === 1) return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      withdrawn = true;
      return withdrawalReceipt("withdrawn");
    });
    await open(accepted, owner, place, () => Response.json(withdrawn ? [] : [storedPost]), undefined, { available: true, respond });
    await vi.waitFor(() => expect(button("Retirer l’actualité")).toBeEnabled());
    await click("Retirer l’actualité");
    await click("Confirmer le retrait");
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette actualité est encore publiée selon le reçu relu."));
    await click("Reprendre le retrait");
    expect(attempts).toBe(1);
    await click("Confirmer le retrait");
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité retirée"));
    expect(respond.mock.calls).toEqual([[legacyId, "DELETE"], [legacyId, "GET"], [legacyId, "DELETE"]]);
  });
});

describe("publishing from the native merchant workspace", () => {
  const notAttempted = "post_publication_not_attempted";
  const refused = () => Response.json({ error: "Publication refusée" }, { status: 403 });

  it("garde la saisie modifiable sans relire le fil quand la première publication n’a pas commencé", async () => {
    let attempts = 0;
    const read = vi.fn(() => Response.json([]));
    const editor = await open(({ requestId, title }) => ++attempts === 1 ? unavailable(notAttempted)
      : Response.json({ id: requestId, title }, { status: 201 }), owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await click("Enregistrer le brouillon");
    await click("Publier");
    expect(read).toHaveBeenCalledTimes(1);
    expect(host).toHaveTextContent("La publication n’a pas commencé");
    expect(editor.title).toHaveValue(draft.title);
    expect(editor.body).toHaveValue(draft.body);
    expect(button("Publier")).toBeEnabled();
    expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);

    restart();
    const restored = await open(editor.send);
    expect(restored.title).toHaveValue(draft.title);
    expect(restored.body).toHaveValue(draft.body);
    restored.body.value = "Horaire corrigé";
    await click("Publier");
    expect(editor.send.mock.calls).toEqual([[fullDraft], [{ ...fullDraft, body: "Horaire corrigé" }]]);
    expect(host).toHaveTextContent("Actualité publiée");
  });

  it.each([[503, "post_edit_not_attempted"], [500, notAttempted]] as const)(
    "ne déverrouille pas une publication incertaine sur une réponse différente (%i, %s)", async (status, code) => {
      let sent = false;
      const read = vi.fn(() => sent ? unavailable(notAttempted) : Response.json([]));
      const editor = await open(() => { sent = true; return unavailable(code, status); }, owner, place, read);
      editor.title.value = draft.title;
      editor.body.value = draft.body;
      await click("Publier");
      expect(read).toHaveBeenCalledTimes(2);
      expect(button("Vérifier les actualités")).toBeEnabled();
      expect(button("Publier")).toBeDisabled();
      expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    },
  );

  it.each(["refus", "interruption"])("conserve la référence initiale si la reprise est refusée (%s)", async step => {
    let attempts = 0;
    const editor = await open(() => ++attempts === 1 ? unavailable()
      : step === "refus" ? refused() : unavailable(notAttempted), owner, place,
      () => attempts < 2 ? Response.json([]) : unavailable());
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await click("Publier");
    await click("Reprendre le brouillon");
    await click("Publier");
    const [first] = editor.send.mock.calls[0];
    expect(editor.send.mock.calls).toEqual([[fullDraft], [first]]);
    expect(button("Publier")).toBeDisabled();
    expect(button("Vérifier les actualités")).toBeEnabled();
    expect(host).not.toHaveTextContent("La publication n’a pas commencé");

    restart();
    const restored = await open(accepted, owner, place, () => Response.json([{ ...draft, id: first.requestId }]));
    expect(button("Publier")).toBeDisabled();
    await click("Vérifier les actualités");
    expect(host).toHaveTextContent("Actualité publiée");
    expect(restored.send).not.toHaveBeenCalled();
  });

  it.each(["transfert", "panne du catalogue", "conditions manquantes"])(
    "revérifie les droits après un refus de publication sans renvoi (%s)", async step => {
      let sent = false, checks = 0;
      const editor = await open(() => { sent = true; return refused(); }, owner, place, undefined, undefined,
        undefined, undefined, () => {
          if (!sent) return;
          if (++checks === 1 && step === "panne du catalogue") return unavailable();
          return step === "conditions manquantes" ? undefined : Response.json([]);
        });
      editor.title.value = draft.title;
      editor.body.value = draft.body;
      await click("Publier");
      expect(checks).toBe(1);
      if (step === "panne du catalogue") {
        await vi.waitFor(() => expect(button("Revérifier mes droits")).toBeEnabled());
        expect(button("Publier")).toBeDisabled();
        await act(async () => { editor.submit(); });
        await click("Revérifier mes droits");
      }
      if (step === "conditions manquantes") {
        expect(host).toHaveTextContent("Publication refusée");
        expect(editor.title).toHaveValue(draft.title);
        expect(editor.body).toHaveValue(draft.body);
        await vi.waitFor(() => expect(button("Publier")).toBeEnabled());
      } else {
        await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer."));
        expect(button("Publier")).not.toBeDefined();
      }
      expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    },
  );

  it("n’actualise pas la gestion d’une autre fiche si le refus arrive après la navigation", async () => {
    let finish!: (result: Response) => void;
    const catalogue = vi.fn(() => undefined);
    const editor = await open(() => new Promise<Response>(resolve => { finish = resolve; }),
      owner, place, undefined, undefined, undefined, undefined, catalogue);
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await click("Publier");
    await click("Retour aux fiches");
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(otherPlace.name))!.click());
    const before = catalogue.mock.calls.length;
    await act(async () => finish(refused()));
    expect(host.querySelector("h2")).toHaveTextContent(otherPlace.name);
    expect(host).not.toHaveTextContent("Publication refusée");
    expect(catalogue).toHaveBeenCalledTimes(before);
    expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
  });

  it("attributes a late confirmation to the submitted listing and does not reload the newly selected listing", async () => {
    let finish!: (result: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const read = vi.fn((_id: string) => Response.json([]));
    const editor = await open(() => pending, owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(place.id));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => { editor.submit(); });
    await act(async () => button("Retour aux fiches")!.click());
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(otherPlace.name))!.click());
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(otherPlace.id));
    const before = read.mock.calls.filter(([id]) => id === otherPlace.id).length;

    await act(async () => finish(accepted()));
    expect(host.querySelector("h2")).toHaveTextContent(otherPlace.name);
    expect(host).not.toHaveTextContent("Actualité publiée");
    expect(read.mock.calls.filter(([id]) => id === otherPlace.id)).toHaveLength(before);
    expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    expect(cache.getQueryState(["qmaps-owned-posts", place.id])?.isInvalidated).toBe(true);

    await act(async () => button("Retour aux fiches")!.click());
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(place.name))!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
    expect(host.querySelector("h2")).toHaveTextContent(place.name);
    expect(editor.send).toHaveBeenCalledTimes(1);
  });

  it("keeps a confirmed publication if its list fails to reload and retries only the read", async () => {
    const record = { id: "44ec79c7-11f9-402f-9236-2d50cbf4afaf", ...draft };
    const read = vi.fn((_id: string) => Response.json([record]))
      .mockImplementationOnce(() => Response.json([]))
      .mockImplementationOnce(() => Response.json({ error: "Liste temporairement indisponible" }, { status: 503 }));
    const editor = await open(accepted, owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(place.id));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => { editor.submit(); });

    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger les actualités publiées."));
    expect(host).toHaveTextContent("Actualité publiée");
    expect(host).not.toHaveTextContent("Aucune actualité publiée.");
    await act(async () => button("Réessayer de charger les actualités")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(draft.title));
    expect(read.mock.calls).toEqual([[place.id], [place.id], [place.id]]);
    expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
  });

  it("allows a retry when refreshing published news stalls", async () => {
    const read = vi.fn(async (_id: string) => Response.json([storedPost]))
      .mockImplementationOnce(async () => Response.json([]))
      .mockImplementationOnce(() => new Promise<Response>(() => {}));
    const editor = await open(accepted, owner, place, read);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune actualité publiée."));
    vi.useFakeTimers();
    try {
      await act(async () => { void cache.invalidateQueries({ queryKey: ["qmaps-owned-posts", place.id], exact: true }); });
      expect(read.mock.calls).toEqual([[place.id], [place.id]]);
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(button("Réessayer de charger les actualités")).toBeEnabled();
      await click("Réessayer de charger les actualités");
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(host).toHaveTextContent(draft.title);
      expect(read.mock.calls).toEqual([[place.id], [place.id], [place.id]]);
      expect(editor.send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores an explicitly saved draft only to that account and listing, without any publication", async () => {
    const original = await open(accepted);
    original.title.value = draft.title;
    original.body.value = draft.body;
    expect(button("Enregistrer le brouillon")).toBeDefined();
    await act(async () => button("Enregistrer le brouillon")!.click());
    expect(host).toHaveTextContent("Brouillon enregistré dans cet onglet.");
    expect(original.send).not.toHaveBeenCalled();

    restart();
    const otherListing = await open(accepted, owner, otherPlace);
    expect(otherListing.title.value).toBe("");
    expect(otherListing.body.value).toBe("");
    expect(otherListing.send).not.toHaveBeenCalled();
    restart();
    const secondAccount = await open(accepted, otherOwner);
    expect(secondAccount.title.value).toBe("");
    expect(secondAccount.body.value).toBe("");
    expect(secondAccount.send).not.toHaveBeenCalled();
    restart();
    const restored = await open(accepted);
    expect(restored.title.value).toBe(draft.title);
    expect(restored.body.value).toBe(draft.body);
    expect(restored.send).not.toHaveBeenCalled();
  });

  it("restores and publishes a draft at the Unicode character limits without truncation", async () => {
    const unicode = { title: "𠮷".repeat(100), body: "🧪".repeat(2000) };
    const original = await open(accepted);
    original.title.value = unicode.title;
    original.body.value = unicode.body;
    await click("Enregistrer le brouillon");
    expect(host).toHaveTextContent("Brouillon enregistré dans cet onglet.");
    expect(original.send).not.toHaveBeenCalled();

    restart();
    const restored = await open(({ requestId, title }) => Response.json({ id: requestId, title }, { status: 201 }));
    expect(restored.title.value).toBe(unicode.title);
    expect(restored.body.value).toBe(unicode.body);
    await act(async () => restored.submit());
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
    expect(restored.send).toHaveBeenCalledExactlyOnceWith({ ...unicode, requestId: expect.stringMatching(uuid) });
  });

  it.each([
    { title: "𠮷".repeat(101), body: draft.body },
    { title: draft.title, body: "🧪".repeat(2001) },
    { title: "Titre\ud800", body: draft.body },
    { title: draft.title, body: "Texte\u0000interdit" },
  ])("rejects invalid new post content without POST", async ({ title, body }) => {
    const editor = await open(accepted);
    editor.title.value = title;
    editor.body.value = body;
    await act(async () => editor.submit());
    expect(host).toHaveTextContent("Le titre est limité à 100 caractères et le texte à 2 000.");
    expect(editor.send).not.toHaveBeenCalled();
    expect(editor.title.value).toBe(title);
    expect(editor.body.value).toBe(body);
  });

  it("recovers the exact Unicode publication reference across a reload after a lost response", async () => {
    const unicode = { title: "𠮷".repeat(100), body: "🧪".repeat(2000) };
    let published: { id: string; title: string; body: string };
    const original = await open(({ requestId, title, body }) => {
      published = { id: requestId, title, body };
      return Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 });
    });
    original.title.value = unicode.title;
    original.body.value = unicode.body;
    await click("Enregistrer le brouillon");
    await act(async () => original.submit());
    await vi.waitFor(() => expect(button("Reprendre le brouillon")).toBeEnabled());
    expect(original.send).toHaveBeenCalledExactlyOnceWith({ ...unicode, requestId: expect.stringMatching(uuid) });

    restart();
    const restored = await open(accepted, owner, place, () => Response.json([published]));
    expect(restored.form).toHaveTextContent("L’envoi n’est pas confirmé. Consultez les actualités");
    await click("Vérifier les actualités");
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
    expect(restored.send).not.toHaveBeenCalled();
  });

  it("keeps the saved draft after a failed publication and removes it only when publication is confirmed", async () => {
    let denied = true;
    const editor = await open(() => denied
      ? Response.json({ error: "Publication suspendue" }, { status: 403 })
      : accepted());
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => button("Enregistrer le brouillon")?.click());
    await act(async () => { editor.submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Publication suspendue"));
    restart();
    denied = false;
    const restored = await open(accepted);
    expect(restored.title.value).toBe(draft.title);
    expect(restored.body.value).toBe(draft.body);
    await act(async () => { restored.submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
    expect(restored.title.value).toBe("");
    expect(restored.body.value).toBe("");
    expect(restored.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    restart();
    const blank = await open(accepted);
    expect(blank.title.value).toBe("");
    expect(blank.body.value).toBe("");
  });

  it("cannot erase a newer saved draft when an earlier publication completes after navigation", async () => {
    let finish!: (result: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const original = await open(() => pending);
    original.title.value = draft.title;
    original.body.value = draft.body;
    await act(async () => button("Enregistrer le brouillon")!.click());
    await act(async () => { original.submit(); });
    expect(original.send).toHaveBeenCalledExactlyOnceWith(fullDraft);

    restart();
    const newEditor = await open(accepted);
    // Re-saving the same text creates a new local draft after navigation.
    await act(async () => button("Enregistrer le brouillon")!.click());
    await act(async () => finish(accepted()));
    expect(newEditor.send).not.toHaveBeenCalled();
    restart();
    const restored = await open(accepted);
    expect(restored.title.value).toBe(draft.title);
    expect(restored.body.value).toBe(draft.body);
    await act(async () => button("Effacer le brouillon")!.click());
    expect(restored.title.value).toBe("");
    expect(restored.body.value).toBe("");
    expect(restored.send).not.toHaveBeenCalled();
    restart();
    expect((await open(accepted)).title.value).toBe("");
  });

  it("does not clear a saved draft on a response without a confirmed publication id", async () => {
    const editor = await open(() => Response.json({ title: draft.title }, { status: 201 }));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => button("Enregistrer le brouillon")!.click());
    await act(async () => { editor.submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("La publication n’a pas pu être confirmée."));
    expect(host).not.toHaveTextContent("Actualité publiée");
    restart();
    expect((await open(accepted)).body.value).toBe(draft.body);
  });

  it.each(["503", "network", "absent receipt", "wrong receipt title"])(
    "confirms an ambiguous %s only by reading the exact committed post without resending", async failure => {
      let committed: (typeof draft & { id: string }) | null = null;
      const read = vi.fn((_id: string) => Response.json(committed ? [committed] : []));
      const editor = await open(({ requestId, title, body }) => {
        committed = { id: requestId, title, body };
        if (failure === "network") throw new TypeError("Connexion interrompue");
        if (failure === "absent receipt") return new Response(null, { status: 204 });
        if (failure === "wrong receipt title") return Response.json({ id: requestId, title: "Autre actualité" }, { status: 201 });
        return Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 });
      }, owner, place, read);
      await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(place.id));
      editor.title.value = draft.title;
      editor.body.value = draft.body;
      await click("Enregistrer le brouillon");
      await act(async () => { editor.submit(); });

      await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
      expect(editor.title.value).toBe("");
      expect(editor.body.value).toBe("");
      expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
      expect(read.mock.calls).toEqual([[place.id], [place.id]]);
      await act(async () => { editor.submit(); });
      expect(editor.send).toHaveBeenCalledTimes(1);

      restart();
      const next = await open(accepted);
      expect(next.body.value).toBe("");
      expect(next.send).not.toHaveBeenCalled();
    },
  );

  it("retries a stalled publication check without sending the draft again", async () => {
    let committed: (typeof draft & { id: string }) | null = null;
    const read = vi.fn(async (_id: string) => Response.json(committed ? [committed] : []))
      .mockImplementationOnce(async () => Response.json([]))
      .mockImplementationOnce(() => new Promise<Response>(() => {}));
    const editor = await open(({ requestId, title, body }) => {
      committed = { id: requestId, title, body };
      return Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 });
    }, owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(place.id));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await click("Enregistrer le brouillon");

    vi.useFakeTimers();
    try {
      await act(async () => { editor.submit(); });
      expect(button("Vérifier les actualités")).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(host).toHaveTextContent("Impossible de vérifier les actualités. Votre saisie est conservée.");
      expect(editor.title.value).toBe(draft.title);
      expect(editor.body.value).toBe(draft.body);
      expect(button("Vérifier les actualités")).toBeEnabled();

      act(() => onlineManager.setOnline(false));
      await click("Vérifier les actualités");
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(host).toHaveTextContent("Actualité publiée");
      expect(editor.body.value).toBe("");
      expect(read.mock.calls).toEqual([[place.id], [place.id], [place.id]]);
      expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    } finally {
      act(() => onlineManager.setOnline(true));
      vi.useRealTimers();
    }
  });

  it("ne déduit pas un reçu d’un texte identique enregistré sous un identifiant classique différent", async () => {
    let seenByPublic = false;
    const read = vi.fn((_id: string) => Response.json(seenByPublic ? [{ id: legacyId, ...draft }] : []));
    const editor = await open(() => {
      seenByPublic = true;
      return Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 });
    }, owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(place.id));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => { editor.submit(); });

    await vi.waitFor(() => expect(button("Préparer une autre actualité")).toBeEnabled());
    expect(read.mock.calls).toEqual([[place.id], [place.id]]);
    expect(host).not.toHaveTextContent("Actualité publiée");
    expect(editor.body.value).toBe(draft.body);
    expect(button("Publier")).toBeDisabled();
    await act(async () => { editor.submit(); });
    expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    expect(editor.send.mock.calls[0][0].requestId).not.toBe(legacyId);
    await click("Préparer une autre actualité");
    expect(editor.send).toHaveBeenCalledTimes(1);
  });

  it("débloque seulement après une reprise volontaire quand le fil relu ne contient pas la tentative", async () => {
    let failure = true;
    const read = vi.fn((_id: string) => Response.json([]));
    const editor = await open(({ requestId, title }) => failure
      ? Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 })
      : Response.json({ id: requestId, title }, { status: 201 }), owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(place.id));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => { editor.submit(); });

    await vi.waitFor(() => expect(button("Reprendre le brouillon")).toBeEnabled());
    expect(button("Publier")).toBeDisabled();
    expect(host).not.toHaveTextContent("Actualité publiée");
    expect(editor.body.value).toBe(draft.body);
    await act(async () => { editor.submit(); });
    expect(editor.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    await click("Reprendre le brouillon");
    expect(button("Publier")).toBeEnabled();
    expect(editor.send).toHaveBeenCalledTimes(1);

    failure = false;
    await act(async () => { editor.submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
    expect(editor.send.mock.calls).toEqual([[fullDraft], [editor.send.mock.calls[0][0]]]);
  });

  it.each([[401, "Session requise"], [409, "Session modifiée"]] as const)(
    "conserve la référence du premier envoi quand la reprise manuelle reçoit %i",
    async (status, error) => {
      let sends = 0;
      const read = vi.fn((_id: string) => Response.json([]));
      const editor = await open(() => ++sends === 1
        ? Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 })
        : Response.json({ error }, { status }), owner, place, read);
      await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(place.id));
      editor.title.value = draft.title;
      editor.body.value = draft.body;
      await act(async () => { editor.submit(); });
      await vi.waitFor(() => expect(button("Reprendre le brouillon")).toBeEnabled());
      await click("Reprendre le brouillon");
      await act(async () => { editor.submit(); });

      expect(editor.send.mock.calls).toEqual([[fullDraft], [editor.send.mock.calls[0][0]]]);
      expect(read.mock.calls).toEqual([[place.id], [place.id]]);
      expect(host).not.toHaveTextContent("Actualité publiée");
      expect(button("Vérifier ma connexion")).toBeEnabled();
      expect(button("Publier")).not.toBeDefined();
      await act(async () => { editor.submit(); });
      expect(editor.send).toHaveBeenCalledTimes(2);

      restart();
      const other = await open(accepted, otherOwner, place, read);
      expect(button("Vérifier ma connexion")).not.toBeDefined();
      expect(other.title.value).toBe("");
      expect(other.send).not.toHaveBeenCalled();
      restart();

      let receiptVisible = false;
      const { requestId } = editor.send.mock.calls[0][0];
      const receipt = vi.fn((_id: string) => Response.json(receiptVisible ? [{ id: requestId, ...draft }] : []));
      const recovered = await open(accepted, owner, place, receipt);
      await vi.waitFor(() => expect(receipt).toHaveBeenCalledExactlyOnceWith(place.id));
      expect(button("Vérifier ma connexion")).toBeEnabled();
      expect(host.querySelector("#post-title")).toBeNull();
      receiptVisible = true;
      const before = recovered.request.mock.calls.length;
      await click("Vérifier ma connexion");
      await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
      expect(recovered.request.mock.calls.slice(before).map(([url]) => url)).toEqual([
        api + "me", api + "places/" + place.id + "/posts",
      ]);
      expect(host.querySelector<HTMLInputElement>("#post-title")!.value).toBe("");
      expect(recovered.send).not.toHaveBeenCalled();
    },
  );

  it("n’autorise une nouvelle reprise de la même référence qu’après le même compte et une relecture valide", async () => {
    let sends = 0;
    let session = () => Response.json(owner);
    let postRead = () => Response.json([]);
    const editor = await open(({ requestId, title }) => {
      if (++sends === 1) return Response.json({ error: "Indisponible" }, { status: 503 });
      if (sends === 2) return Response.json({ error: "Session modifiée" }, { status: 409 });
      return Response.json({ id: requestId, title }, { status: 201 });
    }, owner, place, () => postRead(), () => session());
    editor.title.value = "Autre brouillon enregistré";
    editor.body.value = "Conserver aussi mon autre texte enregistré.";
    await click("Enregistrer le brouillon");
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => { editor.submit(); });
    await click("Reprendre le brouillon");
    await act(async () => { editor.submit(); });
    expect(button("Vérifier ma connexion")).toBeEnabled();

    let before = editor.request.mock.calls.length;
    session = () => Response.json(otherOwner);
    await click("Vérifier ma connexion");
    expect(host).toHaveTextContent("Le compte a changé");
    expect(host.querySelector("#post-title")).toBeNull();
    session = () => Response.json({ error: "Indisponible" }, { status: 503 });
    await click("Vérifier ma connexion");
    expect(host).toHaveTextContent("Connexion non confirmée");
    expect(editor.request.mock.calls.slice(before).map(([url]) => url)).toEqual([api + "me", api + "me"]);
    expect(editor.send).toHaveBeenCalledTimes(2);

    session = () => Response.json(owner);
    postRead = () => Response.json({ error: "Indisponible" }, { status: 503 });
    await click("Vérifier ma connexion");
    expect(button("Vérifier ma connexion")).toBeEnabled();
    expect(button("Reprendre le brouillon")).not.toBeDefined();
    expect(editor.send).toHaveBeenCalledTimes(2);

    const postsPath = api + "places/" + place.id + "/posts";
    before = editor.request.mock.calls.length;
    postRead = () => Response.json([]);
    await click("Vérifier ma connexion");
    expect(editor.request.mock.calls.slice(before).map(([url]) => url)).toEqual([api + "me", postsPath]);
    expect(button("Publier")).toBeDisabled();
    expect(host.querySelector<HTMLInputElement>("#post-title")!.value).toBe(draft.title);
    expect(host.querySelector<HTMLTextAreaElement>("#post-body")!.value).toBe(draft.body);
    await click("Reprendre le brouillon");
    expect(editor.send).toHaveBeenCalledTimes(2);
    await act(async () => { editor.submit(); });
    expect(editor.send.mock.calls).toEqual([[fullDraft], [editor.send.mock.calls[0][0]], [editor.send.mock.calls[0][0]]]);
    expect(host).toHaveTextContent("Actualité publiée");
  });

  it.each([[401, "Session requise"], [409, "Session modifiée"], [409, "Référence déjà utilisée pour une autre publication"]] as const)(
    "laisse les refus définitifs hors du verrou de reprise de session (%i %s)",
    async (status, error) => {
      let sends = 0;
      const conflict = error.startsWith("Référence");
      const editor = await open(() => conflict && ++sends === 1
        ? Response.json({ error: "Indisponible" }, { status: 503 })
        : Response.json({ error }, { status }));
      editor.title.value = draft.title;
      editor.body.value = draft.body;
      await act(async () => { editor.submit(); });
      if (conflict) {
        await click("Reprendre le brouillon");
        await act(async () => { editor.submit(); });
      }
      expect(host).toHaveTextContent(error);
      expect(button("Vérifier ma connexion")).not.toBeDefined();
      expect(button("Publier")).toBeEnabled();
      expect(editor.title.value).toBe(draft.title);
      expect(editor.send).toHaveBeenCalledTimes(conflict ? 2 : 1);
    },
  );

  it("conserve l’incertitude et sa saisie seulement sur la même fiche et le même compte après rechargement", async () => {
    let readBlocked = false;
    const read = vi.fn((_id: string) => readBlocked
      ? Response.json({ error: "Liste temporairement indisponible" }, { status: 503 })
      : Response.json([]));
    const failed = await open(() => {
      readBlocked = true;
      return Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 });
    }, owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(place.id));
    failed.title.value = draft.title;
    failed.body.value = draft.body;
    await act(async () => { failed.submit(); });
    await vi.waitFor(() => expect(button("Vérifier les actualités")).toBeEnabled());
    expect(failed.send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    expect(read.mock.calls).toEqual([[place.id], [place.id]]);
    expect(button("Publier")).toBeDisabled();
    expect(button("Reprendre le brouillon")).not.toBeDefined();

    restart();
    const other = await open(accepted, owner, otherPlace);
    expect(other.title.value).toBe("");
    expect(other.send).not.toHaveBeenCalled();
    expect(button("Vérifier les actualités")).not.toBeDefined();
    restart();
    const otherAccount = await open(accepted, otherOwner, place);
    expect(otherAccount.title.value).toBe("");
    expect(otherAccount.send).not.toHaveBeenCalled();
    expect(button("Vérifier les actualités")).not.toBeDefined();
    restart();

    const pending = await open(accepted, owner, place, read);
    expect(pending.title.value).toBe(draft.title);
    expect(pending.body.value).toBe(draft.body);
    expect(button("Publier")).toBeDisabled();
    await vi.waitFor(() => expect(button("Vérifier les actualités")).toBeEnabled());
    expect(button("Reprendre le brouillon")).not.toBeDefined();
    await act(async () => { pending.submit(); });
    expect(pending.send).not.toHaveBeenCalled();
    const before = read.mock.calls.length;

    readBlocked = false;
    await click("Vérifier les actualités");
    await vi.waitFor(() => expect(button("Reprendre le brouillon")).toBeEnabled());
    expect(read.mock.calls.slice(before)).toEqual([[place.id]]);
    expect(button("Publier")).toBeDisabled();
    expect(pending.send).not.toHaveBeenCalled();
  });

  it("accepts the legacy exact title and random receipt id without changing the old server contract", async () => {
    const { send, title, body, submit, request } = await open(accepted);
    title.value = draft.title;
    body.value = draft.body;
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));

    expect(title.value).toBe("");
    expect(body.value).toBe("");
    await act(async () => { submit(); });
    expect(send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    expect(request.mock.calls.filter(([, options]) => options.method === "POST").map(([url]) => url)).toEqual([
      api + "places/" + place.id + "/posts?account=" + owner.id,
    ]);
    expect(send.mock.calls[0][0].requestId).not.toBe(legacyId);
  });

  it("keeps the draft after a refused request and clears it only on a successful retry", async () => {
    let reject = true;
    const { send, title, body, submit } = await open(() => reject
      ? Response.json({ error: "Conditions de publication requises" }, { status: 403 })
      : accepted());
    title.value = draft.title;
    body.value = draft.body;
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Conditions de publication requises"));
    expect(title.value).toBe(draft.title);
    expect(body.value).toBe(draft.body);
    expect(host).not.toHaveTextContent("Actualité publiée");
    reject = false;
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(title.value).toBe(""));
    expect(body.value).toBe("");
    expect(send.mock.calls).toEqual([[fullDraft], [fullDraft]]);
  });

  it("keeps a pending submission single and leaves its inputs untouched until confirmation", async () => {
    let finish!: (result: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const { send, title, body, form, submit } = await open(() => pending);
    title.value = draft.title;
    body.value = draft.body;
    await act(async () => { submit(); submit(); });
    expect(send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    expect(title).toBeDisabled();
    expect(body).toBeDisabled();
    expect(form).toHaveAttribute("aria-busy", "true");
    expect(title.value).toBe(draft.title);
    await act(async () => finish(accepted()));
    await vi.waitFor(() => expect(title).toBeEnabled());
    expect(title.value).toBe("");
    expect(body.value).toBe("");
  });

  it("lets the merchant finish verification when the publication response and first read stall", async () => {
    let saved: Submission | undefined;
    let verificationReads = 0;
    const stalledResponse = () => new Response(new ReadableStream(), { headers: { "Content-Type": "application/json" } });
    const { send, title, body, submit, request } = await open(submission => {
      saved = submission;
      return stalledResponse();
    }, owner, place, () => {
      if (!saved) return Response.json([]);
      if (++verificationReads === 1) return stalledResponse();
      return Response.json([{ id: saved.requestId, title: saved.title, body: saved.body }]);
    });
    vi.useFakeTimers();
    try {
      title.value = draft.title;
      body.value = draft.body;
      await act(async () => { submit(); });
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      const post = request.mock.calls.find(([, options]) => options.method === "POST");
      expect(post?.[1].signal?.aborted).toBe(true);
      expect(verificationReads).toBe(1);
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(title).toHaveValue(draft.title);
      expect(body).toHaveValue(draft.body);
      expect(host).toHaveTextContent("Impossible de vérifier les actualités");
      await click("Vérifier les actualités");
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(host).toHaveTextContent("Actualité publiée");
      expect(title).toHaveValue("");
      expect(body).toHaveValue("");
      expect(verificationReads).toBe(2);
      expect(send).toHaveBeenCalledExactlyOnceWith(fullDraft);
    } finally {
      vi.useRealTimers();
    }
  });
});
