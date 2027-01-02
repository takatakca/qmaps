import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceCategories from "@/components/account/OwnedPlaceCategories";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => {
  const original = await importOriginal<typeof import("@/lib/ownedApi")>();
  const request = vi.fn();
  return {
    ...original, ownedApi: request,
    ownedApiWithDeadline: (path: string, signal: AbortSignal, method = "GET", body?: unknown) =>
      original.withOwnedRequestDeadline(signal, bounded => request(path, method, body, bounded)),
  };
});

const api = vi.mocked(ownedApi);
const place = "a4000000-0000-4000-8000-000000000001";
const viewer = "b4000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/categories?account=${viewer}`;
const A = "c0000000-0000-4000-8000-00000000000a";
const B = "c0000000-0000-4000-8000-00000000000b";
const catalogue = [
  { id: A, slug: "restaurants", name: "Restaurants", icon: "🍽️" },
  { id: B, slug: "cafes", name: "Cafés", icon: "☕" },
];
const loaded = (ids: string[]) => ({ id: place, category_ids: ids, catalogue });

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
async function mount(onManagementMissing?: () => Promise<boolean>) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceCategories place={place} viewer={viewer} onManagementMissing={onManagementMissing} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("[aria-label='Catégories']")).not.toBeNull());
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(cb => { act(cb); });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  host.remove();
  client.clear();
  notifyManager.setNotifyFunction(cb => { cb(); });
  vi.unstubAllGlobals();
  api.mockReset();
});
function clickCategory(name: string) {
  const btn = [...host.querySelectorAll("button[aria-pressed]")].find(b => b.textContent?.includes(name))! as HTMLButtonElement;
  btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
function save() {
  const btn = [...host.querySelectorAll("button")].find(b => b.textContent === "Enregistrer les catégories")! as HTMLButtonElement;
  return act(async () => btn.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

describe("catégories dans Mon commerce", () => {
  it("attend une relecture complète avant de confirmer un ajout avec une catégorie inactive", async () => {
    const inherited = "c0000000-0000-4000-8000-00000000000c";
    const inactive = [{ id: inherited, name: "Catégorie héritée" }];
    const updated = loaded([A, B, inherited]);
    api.mockResolvedValueOnce({ ...loaded([A, inherited]), inactive_assigned: inactive })
      .mockRejectedValueOnce(new Error("Réponse perdue"))
      .mockResolvedValueOnce({ ...updated, inactive_assigned: [] })
      .mockResolvedValueOnce({ ...updated, inactive_assigned: inactive });
    await mount();
    await act(async () => clickCategory("Cafés"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Vos choix sont conservés."));
    expect(host).not.toHaveTextContent("Catégories enregistrées.");
    expect(host).toHaveTextContent("Catégorie héritée");
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(host.querySelector("[aria-label='Retirer la catégorie inactive Catégorie héritée']")).toBeEnabled();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET", "GET"]);
  });

  it.each([
    { cause: "active et inactive", data: { ...loaded([A]), inactive_assigned: [{ id: A, name: "Ambiguë" }] } },
    { cause: "attribuée deux fois", data: { ...loaded([A, A]), inactive_assigned: [] } },
    { cause: "en double dans le catalogue", data: { ...loaded([A]), catalogue: [...catalogue, catalogue[0]], inactive_assigned: [] } },
  ])("refuse une catégorie $cause et relit sans écriture", async ({ data }) => {
    api.mockResolvedValueOnce(data).mockResolvedValueOnce({ ...loaded([A]), inactive_assigned: [] });
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceCategories place={place} viewer={viewer} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger les catégories."));
    expect(host.querySelector("[aria-label='Catégories']")).toBeNull();
    await act(async () => host.querySelector("button")!.click());
    await vi.waitFor(() => expect(host.querySelector("[aria-pressed=true]")).toHaveTextContent("Restaurants"));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET"]);
  });

  it("relit les catégories exactes après une réponse de sauvegarde suspendue", async () => {
    const inherited = "c0000000-0000-4000-8000-00000000000c";
    const initial = { ...loaded([A, inherited]), inactive_assigned: [{ id: inherited, name: "Catégorie héritée" }] };
    api.mockResolvedValueOnce(initial).mockReturnValueOnce(new Promise(() => {}))
      .mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce({ ...initial, category_ids: [A, B, inherited] });
    await mount();
    await act(async () => clickCategory("Cafés"));
    vi.useFakeTimers();
    await save();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Vérification de l’enregistrement…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Vos choix sont conservés.");
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(host).toHaveTextContent("Catégories enregistrées.");
    expect(host).toHaveTextContent("Catégorie héritée");
    expect(api.mock.calls.map(([path, method]) => [path, method]))
      .toEqual([[endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"]]);
    expect(api.mock.calls.slice(1, 3).map(call => call[3]?.aborted)).toEqual([true, true]);
    expect(api.mock.calls[1][2]).toEqual({ category_ids: [A, B, inherited], expected: [A, inherited] });
  });

  it("envoie l’ensemble sélectionné avec la version attendue", async () => {
    api.mockResolvedValueOnce(loaded([A])).mockResolvedValueOnce({ id: place, category_ids: [A, B] });
    const onSave = vi.fn();
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceCategories place={place} viewer={viewer} onSave={onSave} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host.querySelector("[aria-label='Catégories']")).not.toBeNull());
    await act(async () => clickCategory("Cafés"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", { category_ids: [A, B].sort(), expected: [A] }, expect.any(AbortSignal));
    expect(onSave).toHaveBeenCalledExactlyOnceWith([A, B]);
  });

  it("désactive l’enregistrement sans changement", async () => {
    api.mockResolvedValueOnce(loaded([A]));
    await mount();
    const btn = [...host.querySelectorAll("button")].find(b => b.textContent === "Enregistrer les catégories");
    expect(btn).toBeDisabled();
  });

  it("peut tout retirer et envoie un ensemble vide", async () => {
    api.mockResolvedValueOnce(loaded([A])).mockResolvedValueOnce({ id: place, category_ids: [] });
    await mount();
    await act(async () => clickCategory("Restaurants"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", { category_ids: [], expected: [A] }, expect.any(AbortSignal));
  });

  it("conserve une catégorie inactive pendant un ajout, puis permet son retrait explicite", async () => {
    const inherited = "c0000000-0000-4000-8000-00000000000c";
    const name = "Torréfacteurs d’origine";
    api.mockResolvedValueOnce({ ...loaded([A, inherited]), inactive_assigned: [{ id: inherited, name }] })
      .mockResolvedValueOnce({ id: place, category_ids: [A, B, inherited] })
      .mockResolvedValueOnce({ id: place, category_ids: [A, B] });
    await mount();
    await act(async () => clickCategory("Cafés"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT",
      { category_ids: [A, B, inherited], expected: [A, inherited] }, expect.any(AbortSignal));

    expect(host).toHaveTextContent(name);
    function inactiveAction(action: string) {
      const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${action} la catégorie inactive ${name}"]`);
      expect(button).toBeEnabled();
      return act(async () => button!.click());
    }
    await inactiveAction("Retirer");
    await inactiveAction("Rétablir");
    expect(api).toHaveBeenCalledTimes(2);
    await inactiveAction("Retirer");
    await save();
    expect(api).toHaveBeenNthCalledWith(3, endpoint, "PUT",
      { category_ids: [A, B], expected: [A, B, inherited] }, expect.any(AbortSignal));
    expect(host).not.toHaveTextContent("Catégorie inactive");
    expect(host).not.toHaveTextContent(name);
  });

  it("conserve les liens non détaillés lorsqu’un ancien serveur fournit seulement les identifiants", async () => {
    const inherited = "c0000000-0000-4000-8000-00000000000c";
    api.mockResolvedValueOnce(loaded([inherited]))
      .mockResolvedValueOnce({ id: place, category_ids: [B, inherited] });
    await mount();
    await act(async () => clickCategory("Cafés"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT",
      { category_ids: [B, inherited], expected: [inherited] }, expect.any(AbortSignal));
  });

  it("recharge après un conflit de version en conservant les choix", async () => {
    api.mockResolvedValueOnce(loaded([]))
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"))
      .mockResolvedValueOnce(loaded([B]));
    await mount();
    await act(async () => clickCategory("Restaurants"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Les catégories ont changé pendant votre modification."));
    expect(host.querySelector("button[aria-pressed='true']")).toHaveTextContent("Restaurants");
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });

  it("relit après une réponse perdue et ne confirme que l’ensemble réellement enregistré", async () => {
    api.mockResolvedValueOnce(loaded([]))
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockResolvedValueOnce(loaded([A]));
    await mount();
    await act(async () => clickCategory("Restaurants"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });
});

describe("reprise de la gestion des catégories", () => {
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
  const methods = () => api.mock.calls.map(([path, method]) => path === "me" ? "me" : method);
  const verify = async () => {
    const control = button("Vérifier ma connexion");
    expect(control).toBeEnabled();
    await act(async () => control!.click());
  };
  const refused = new QmapsRequestError(409, "Session modifiée");
  const other = "b4000000-0000-4000-8000-000000000003";
  async function editAndSave(checkManagement?: () => Promise<boolean>) {
    await mount(checkManagement);
    await act(async () => clickCategory("Cafés"));
    await save();
  }

  it.each([new QmapsRequestError(401, "Connexion requise"), refused])(
    "masque le brouillon après un PUT $status et relit le même compte sans réécriture", async error => {
      api.mockResolvedValueOnce(loaded([A])).mockRejectedValueOnce(error)
        .mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(loaded([A]));
      await editAndSave();
      expect(host).not.toHaveTextContent("Cafés");
      expect(button("Enregistrer les catégories")).toBeUndefined();
      await act(async () => { await client.refetchQueries(); });
      expect(methods()).toEqual(["GET", "PUT"]);
      await verify();
      await vi.waitFor(() => expect(button("Enregistrer les catégories")).toBeEnabled());
      expect(host.querySelectorAll("[aria-pressed=true]")).toHaveLength(2);
      expect(host).not.toHaveTextContent("Session modifiée");
      expect(host).not.toHaveTextContent("Catégories enregistrées.");
      expect(methods()).toEqual(["GET", "PUT", "me", "GET"]);
    },
  );

  it("ne restitue pas le brouillon au second compte après un refus de session", async () => {
    api.mockResolvedValueOnce(loaded([A])).mockRejectedValueOnce(refused)
      .mockResolvedValueOnce({ id: other });
    await editAndSave();
    await verify();
    expect(host).toHaveTextContent("Le compte a changé");
    await act(async () => { await client.refetchQueries(); });
    expect(host).not.toHaveTextContent("Cafés");
    expect(methods()).toEqual(["GET", "PUT", "me"]);
  });

  const missing = new QmapsRequestError(404, "Fiche introuvable");

  it("tolère une ancienne API sans catégories dès la première lecture", async () => {
    const check = vi.fn(async () => false);
    api.mockRejectedValueOnce(missing);
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceCategories place={place} viewer={viewer} onManagementMissing={check} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host).toBeEmptyDOMElement());
    expect(check).not.toHaveBeenCalled();
    expect(methods()).toEqual(["GET"]);
  });

  it.each([true, false])("vérifie une fois la gestion après disparition des catégories (réponse perdue %s)", async lost => {
    const check = vi.fn(async () => false);
    api.mockResolvedValueOnce(loaded([A]));
    if (lost) api.mockRejectedValueOnce(new Error("Réponse perdue"));
    api.mockRejectedValueOnce(missing);
    await editAndSave(check);
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(button("Enregistrer les catégories")).toBeDisabled();
    expect(host).toHaveTextContent("Vos choix sont conservés.");
    expect(host.querySelectorAll("[aria-pressed=true]")).toHaveLength(2);
    await act(async () => { await client.refetchQueries(); });
    expect(check).toHaveBeenCalledTimes(1);
    const beforeRetry = lost ? ["GET", "PUT", "GET"] : ["GET", "PUT"];
    expect(methods()).toEqual(beforeRetry);

    // A failed ownership check must not resume the section or replay the PUT.
    const retry = () => act(async () => button("Réessayer")!.click());
    await retry();
    expect(check).toHaveBeenCalledTimes(2);
    expect(methods()).toEqual(beforeRetry);
    expect(button("Enregistrer les catégories")).toBeDisabled();
    check.mockResolvedValue(true);
    api.mockRejectedValueOnce(new Error("Hors ligne")).mockResolvedValueOnce(loaded([A]));
    await retry();
    expect(button("Enregistrer les catégories")).toBeDisabled();
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    await retry();
    await vi.waitFor(() => expect(button("Enregistrer les catégories")).toBeEnabled());
    expect(host.querySelectorAll("[aria-pressed=true]")).toHaveLength(2);
    expect(host).not.toHaveTextContent("Fiche introuvable");
    expect(host).not.toHaveTextContent("Catégories enregistrées.");
    expect(methods()).toEqual([...beforeRetry, "GET", "GET"]);
  });

  it("garde les choix masqués après un changement de session pendant la reprise", async () => {
    const check = vi.fn(async () => true);
    api.mockResolvedValueOnce(loaded([A])).mockRejectedValueOnce(missing)
      .mockRejectedValueOnce(refused).mockResolvedValueOnce({ id: other });
    await editAndSave(check);
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(host).not.toHaveTextContent("Cafés");
    await verify();
    expect(host).toHaveTextContent("Le compte a changé");
    expect(methods()).toEqual(["GET", "PUT", "GET", "me"]);
  });

  it("revérifie la gestion si la section disparaît après la vérification de session", async () => {
    const check = vi.fn(async () => true);
    api.mockResolvedValueOnce(loaded([A])).mockRejectedValueOnce(refused)
      .mockResolvedValueOnce({ id: viewer }).mockRejectedValueOnce(missing)
      .mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(loaded([A]));
    await editAndSave(check);
    expect(check).not.toHaveBeenCalled();
    await verify();
    expect(check).toHaveBeenCalledTimes(1);
    expect(host).not.toHaveTextContent("Cafés");
    await verify();
    await vi.waitFor(() => expect(button("Enregistrer les catégories")).toBeEnabled());
    expect(methods()).toEqual(["GET", "PUT", "me", "GET", "me", "GET"]);
  });

  it.each([403, 404])("retire les commandes après perte de la gestion (%s)", async status => {
    api.mockResolvedValueOnce(loaded([A])).mockRejectedValueOnce(new QmapsRequestError(status, "Fiche indisponible"));
    await editAndSave();
    expect(host).not.toHaveTextContent("Cafés");
    expect(host.querySelector("button")).toBeNull();
    await act(async () => { await client.refetchQueries(); });
    expect(methods()).toEqual(["GET", "PUT"]);
  });

  it("garde les choix masqués si la relecture autorisée échoue et peut la reprendre", async () => {
    api.mockResolvedValueOnce(loaded([A])).mockRejectedValueOnce(refused)
      .mockResolvedValueOnce({ id: viewer }).mockRejectedValueOnce(new Error("hors ligne"))
      .mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(loaded([A]));
    await editAndSave();
    await verify();
    expect(host).not.toHaveTextContent("Cafés");
    await verify();
    await vi.waitFor(() => expect(button("Enregistrer les catégories")).toBeEnabled());
    expect(methods()).toEqual(["GET", "PUT", "me", "GET", "me", "GET"]);
  });

  it("permet de retirer uniquement le choix désactivé avant la sauvegarde", async () => {
    const C = "c0000000-0000-4000-8000-00000000000c";
    const third = { id: C, name: "Pâtisseries", slug: "patisseries", icon: null };
    api.mockResolvedValueOnce({ ...loaded([A]), catalogue: [...catalogue, third] })
      .mockRejectedValueOnce(new QmapsRequestError(400, "Catégories invalides"))
      .mockResolvedValueOnce({ ...loaded([A]), catalogue: [catalogue[0], third] })
      .mockResolvedValueOnce({ id: place, category_ids: [A, C] });
    await mount();
    await act(async () => clickCategory("Cafés"));
    await act(async () => clickCategory("Pâtisseries"));
    await save();
    expect(methods()).toEqual(["GET", "PUT", "GET"]);
    const remove = () => host.querySelector<HTMLButtonElement>('[aria-label="Retirer le choix indisponible Cafés"]');
    await vi.waitFor(() => expect(remove()).toBeEnabled());
    expect(button("Enregistrer les catégories")).toBeDisabled();
    await act(async () => remove()!.click());
    expect(host.querySelectorAll("[aria-pressed=true]")).toHaveLength(2);
    expect(methods()).toEqual(["GET", "PUT", "GET"]);
    await save();
    expect(api.mock.calls.at(-1)?.[2]).toEqual({ category_ids: [A, C], expected: [A] });
    expect(host).toHaveTextContent("Catégories enregistrées.");
  });

  it("retrouve le choix réactivé sans cocher de nouveau ni réécrire pendant les relectures", async () => {
    api.mockResolvedValueOnce(loaded([A]))
      .mockResolvedValueOnce({ ...loaded([A]), catalogue: [catalogue[0]] })
      .mockResolvedValueOnce(loaded([A]));
    await mount();
    await act(async () => clickCategory("Cafés"));
    await act(async () => { await client.refetchQueries(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("n’est plus disponible"));
    expect(button("Enregistrer les catégories")).toBeDisabled();
    await act(async () => { await client.refetchQueries(); });
    await vi.waitFor(() => expect(button("Enregistrer les catégories")).toBeEnabled());
    expect(host.querySelectorAll("[aria-pressed=true]")).toHaveLength(2);
    expect(methods()).toEqual(["GET", "GET", "GET"]);
  });

  it("confirme une réponse perdue uniquement après rétablissement de la session et relecture exacte", async () => {
    api.mockResolvedValueOnce(loaded([A])).mockRejectedValueOnce(new Error("réponse perdue"))
      .mockRejectedValueOnce(refused).mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(loaded([A, B]));
    await editAndSave();
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(host).not.toHaveTextContent("Cafés");
    await verify();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(methods()).toEqual(["GET", "PUT", "GET", "me", "GET"]);
  });

  it.each(["PUT", "relecture"])("annule la requête %s si le propriétaire quitte l’éditeur", async stage => {
    let release: ((value: unknown) => void) | undefined;
    const held = new Promise(resolve => { release = resolve; });
    api.mockResolvedValueOnce(loaded([A]));
    if (stage === "relecture") api.mockRejectedValueOnce(refused).mockResolvedValueOnce({ id: viewer });
    api.mockReturnValueOnce(held);
    await editAndSave();
    if (stage === "relecture") await verify();
    const signal = api.mock.calls.at(-1)?.[3];
    expect(signal?.aborted).toBe(false);
    await act(async () => root.render(null));
    expect(signal?.aborted).toBe(true);
    await act(async () => release?.(loaded([A, B])));
    expect(methods()).toEqual(stage === "PUT" ? ["GET", "PUT"] : ["GET", "PUT", "me", "GET"]);
    await vi.waitFor(() => expect(client.getQueryData(["qmaps-owned-place-categories", viewer, place])).toBeUndefined());
  });
});
