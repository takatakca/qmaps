import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWaitlistSettings from "@/components/account/OwnedWaitlistSettings";

const place = "24fcef35-3337-4361-8da1-d7d8fba83479";
const viewer = "91214d0f-593c-46f0-ac58-a43d965655a5";
const otherViewer = "1fccf97e-8bd3-4b86-9896-17100f2a8c3b";
const api = "/api/v1/browser/";
const readSettings = `${api}places/${place}/guest-settings`;
const writeSettings = `${readSettings}?account=${viewer}`;
const activate = "Activer la liste d’attente";
const deactivate = "Désactiver la liste d’attente";
const retry = "Relire les réglages";
const opened = "La liste d’attente est ouverte.";
const closed = "La liste d’attente est fermée.";
type Settings = { reservations: boolean; waitlist: boolean };
type WaitlistUpdate = Settings & { waitlist_only: true };
type Reply = () => Response | Promise<Response>;

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function button(label: string) {
  return [...host.querySelectorAll("button")].find(element => element.textContent === label);
}

async function click(label: string) {
  const control = button(label);
  expect(control, label).toBeEnabled();
  await act(async () => control!.click());
}

function simulate(initial: Settings) {
  let settings = initial;
  let currentViewer = viewer;
  let reads = 0;
  let answer: Reply = () => Response.json(settings);
  let accountAnswer: Reply = () => Response.json({ id: currentViewer });
  let writeResult: Reply = () => new Response(null, { status: 204 });
  let applyWrite = true;
  const writes: WaitlistUpdate[] = [];
  const requests = vi.fn(async (url: string, options: RequestInit) => {
    if (url === api + "me" && options.method === "GET") return accountAnswer();
    if (url === readSettings && options.method === "GET") {
      reads++;
      return answer();
    }
    if (url === writeSettings && options.method === "PUT") {
      const data = JSON.parse(String(options.body)) as WaitlistUpdate;
      writes.push(data);
      if (applyWrite) settings = { reservations: data.waitlist_only ? settings.reservations : data.reservations, waitlist: data.waitlist };
      return writeResult();
    }
    throw new Error(`Unexpected settings request to ${url}`);
  });
  vi.stubGlobal("fetch", requests);
  return {
    writes,
    currentSettings: () => settings,
    reads: () => reads,
    methods: () => requests.mock.calls.map(([url, options]) => [options.method, url]),
    useSession: (account: string) => { currentViewer = account; },
    updateElsewhere: (other: Settings) => { settings = other; },
    returnSettings: (reader: Reply) => { answer = reader; },
    returnAccount: (reader: Reply) => { accountAnswer = reader; },
    returnWrite: (writer: Reply, commits = true) => { writeResult = writer; applyWrite = commits; },
  };
}

async function mount() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <OwnedWaitlistSettings place={place} viewer={viewer} />
  </QueryClientProvider>));
}

describe("réglages de la liste d’attente du commerce", () => {
  it("active l’accueil seulement après relecture et préserve les réservations fraîches", async () => {
    const fake = simulate({ reservations: false, waitlist: false });
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent(closed));
    // An independent reservation change must survive toggling the waitlist.
    fake.updateElsewhere({ reservations: true, waitlist: false });
    await click(activate);
    await vi.waitFor(() => expect(host).toHaveTextContent(opened));
    expect(button(deactivate)).toBeEnabled();
    expect(fake.writes).toEqual([{ reservations: true, waitlist: true, waitlist_only: true }]);
    expect(fake.methods()).toEqual([
      ["GET", readSettings], ["GET", readSettings], ["GET", api + "me"],
      ["PUT", writeSettings], ["GET", readSettings],
    ]);
  });

  it("ferme la liste sans activer les réservations", async () => {
    const fake = simulate({ reservations: false, waitlist: true });
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent(opened));
    await click(deactivate);
    await vi.waitFor(() => expect(host).toHaveTextContent(closed));
    expect(fake.writes).toEqual([{ reservations: false, waitlist: false, waitlist_only: true }]);
    expect(fake.reads()).toBe(3);
  });

  it("n’écrit pas si la session change avant le clic", async () => {
    const fake = simulate({ reservations: true, waitlist: false });
    await mount();
    await vi.waitFor(() => expect(button(activate)).toBeEnabled());
    fake.useSession(otherViewer);
    await click(activate);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
    expect(host).not.toHaveTextContent(opened);
    expect(fake.writes).toHaveLength(0);
    expect(fake.methods()).toContainEqual(["GET", api + "me"]);
    expect(fake.methods().every(([method]) => method === "GET")).toBe(true);
  });

  it.each([true, false])("permet de réessayer sans confirmer un réglage non tenté (liste ouverte %s)", async waitlist => {
    const fake = simulate({ reservations: true, waitlist });
    const label = waitlist ? deactivate : activate;
    fake.returnWrite(() => Response.json({
      error: "Service indisponible", code: "guest_settings_update_not_attempted",
    }, { status: 503 }), false);
    await mount();
    await vi.waitFor(() => expect(button(label)).toBeEnabled());
    await click(label);

    await vi.waitFor(() => expect(host).toHaveTextContent("Le réglage n’a pas été enregistré. Vous pouvez réessayer."));
    expect(fake.reads()).toBe(2);
    expect(fake.writes).toHaveLength(1);
    expect(button(label)).toBeEnabled();
    fake.updateElsewhere({ reservations: false, waitlist });
    fake.returnWrite(() => new Response(null, { status: 204 }));
    await click(label);
    await vi.waitFor(() => expect(host).toHaveTextContent(waitlist ? closed : opened));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(fake.writes).toHaveLength(2);
    expect(fake.writes[1]).toEqual({ waitlist: !waitlist, reservations: false, waitlist_only: true });
  });

  it.each([
    [500, { error: "Interruption", code: "guest_settings_update_not_attempted" }],
    [503, { error: "Interruption", code: "waitlist_decision_not_attempted" }],
    [503, { error: "Interruption", code: "guest_settings_update_not_attempted", extra: true }],
  ] as const)("relit la disponibilité si le refus ne correspond pas au réglage (%s, %j)", async (status, body) => {
    const fake = simulate({ reservations: true, waitlist: false });
    fake.returnWrite(() => Response.json(body, { status }));
    await mount();
    await vi.waitFor(() => expect(button(activate)).toBeEnabled());
    await click(activate);
    await vi.waitFor(() => expect(host).toHaveTextContent(opened));
    expect(fake.writes).toHaveLength(1);
    expect(fake.reads()).toBe(3);
  });

  it("confirme l’accueil depuis la lecture si l’écriture a réussi sans reçu", async () => {
    const fake = simulate({ reservations: true, waitlist: false });
    fake.returnWrite(() => Response.json({ error: "Réponse perdue" }, { status: 503 }));
    await mount();
    await vi.waitFor(() => expect(button(activate)).toBeEnabled());
    await click(activate);
    await vi.waitFor(() => expect(host).toHaveTextContent(opened));
    expect(fake.writes).toEqual([{ reservations: true, waitlist: true, waitlist_only: true }]);
    expect(fake.methods().slice(-2)).toEqual([["PUT", writeSettings], ["GET", readSettings]]);
    expect(button(deactivate)).toBeEnabled();
  });

  it("confirme par GET un réglage enregistré dont le PUT reste suspendu", async () => {
    vi.useFakeTimers();
    const fake = simulate({ reservations: true, waitlist: false });
    fake.returnWrite(() => {
      onlineManager.setOnline(false);
      return new Promise(() => {});
    });
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await click(activate);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(host).toHaveTextContent(opened);
    expect(button(deactivate)).toBeEnabled();
    expect(fake.writes).toEqual([{ reservations: true, waitlist: true, waitlist_only: true }]);
    expect(fake.methods().slice(-2)).toEqual([["PUT", writeSettings], ["GET", readSettings]]);
  });

  it("propose une relecture seule si le GET de confirmation reste suspendu", async () => {
    vi.useFakeTimers();
    const fake = simulate({ reservations: true, waitlist: false });
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    fake.returnSettings(() => fake.writes.length ? new Promise(() => {}) : Response.json(fake.currentSettings()));
    await click(activate);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(button(retry)).toBeEnabled();
    expect(button(activate)).toBeUndefined();
    expect(button(deactivate)).toBeUndefined();
    fake.returnSettings(() => Response.json(fake.currentSettings()));
    await click(retry);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(host).toHaveTextContent(opened);
    expect(fake.writes).toHaveLength(1);
  });

  it("sort de la vérification de session suspendue sans demander de changement", async () => {
    vi.useFakeTimers();
    const fake = simulate({ reservations: true, waitlist: false });
    fake.returnAccount(() => new Promise(() => {}));
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await click(activate);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Aucun changement n’a été demandé.");
    expect(button(activate)).toBeEnabled();
    expect(fake.writes).toHaveLength(0);
  });

  it.each([401, 403, 404])("affiche le refus %s même si l’état public a changé", async status => {
    const fake = simulate({ reservations: true, waitlist: false });
    fake.returnWrite(() => {
      fake.updateElsewhere({ reservations: false, waitlist: true });
      return Response.json({ error: "Refus d’accès" }, { status });
    }, false);
    await mount();
    await vi.waitFor(() => expect(button(activate)).toBeEnabled());
    await click(activate);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(
      "Ce compte n’est pas autorisé à modifier la liste d’attente de cette fiche.",
    ));
    expect(fake.currentSettings()).toEqual({ reservations: false, waitlist: true });
    expect(fake.writes).toHaveLength(1);
  });

  it("ne confirme pas un PUT refusé pour changement de session même si un autre onglet ouvre la liste", async () => {
    const fake = simulate({ reservations: true, waitlist: false });
    fake.returnWrite(() => {
      fake.useSession(otherViewer);
      fake.updateElsewhere({ reservations: true, waitlist: true });
      return Response.json({ error: "Session modifiée" }, { status: 409 });
    }, false);
    await mount();
    await vi.waitFor(() => expect(button(activate)).toBeEnabled());
    await click(activate);
    await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé. Ouvrez de nouveau la gestion de cette fiche."));
    expect(host).not.toHaveTextContent(opened);
    expect(host).toHaveTextContent(closed);
    expect(fake.currentSettings()).toEqual({ reservations: true, waitlist: true });
    expect(fake.writes).toEqual([{ reservations: true, waitlist: true, waitlist_only: true }]);
    expect(fake.methods()).toEqual([
      ["GET", readSettings], ["GET", readSettings], ["GET", api + "me"], ["PUT", writeSettings],
    ]);
  });

  it.each([{ reservations: "false", waitlist: false }, { waitlist: false }])(
    "ne suppose pas que les réglages malformés sont fermés et permet de relire (%j)", async malformed => {
      const fake = simulate({ reservations: true, waitlist: false });
      fake.returnSettings(() => Response.json(malformed));
      await mount();
      await vi.waitFor(() => expect(button(retry)).toBeEnabled());
      expect(host).not.toHaveTextContent(closed);
      expect(button(activate)?.disabled ?? true).toBe(true);
      expect(fake.writes).toHaveLength(0);
      fake.returnSettings(() => Response.json({ reservations: true, waitlist: false }));
      await click(retry);
      await vi.waitFor(() => expect(button(activate)).toBeEnabled());
      expect(host).toHaveTextContent(closed);
      expect(fake.methods()).toEqual([["GET", readSettings], ["GET", readSettings]]);
    },
  );

  it("ne réémet pas le PUT si la relecture après écriture échoue", async () => {
    const fake = simulate({ reservations: true, waitlist: false });
    await mount();
    await vi.waitFor(() => expect(button(activate)).toBeEnabled());
    fake.returnSettings(() => fake.writes.length
      ? Response.json({ error: "Lecture temporairement indisponible" }, { status: 503 })
      : Response.json({ reservations: true, waitlist: false }));
    await click(activate);
    await vi.waitFor(() => expect(button(retry)).toBeEnabled());
    expect(host).not.toHaveTextContent(opened);
    expect(button(activate)?.disabled ?? true).toBe(true);
    expect(fake.writes).toEqual([{ reservations: true, waitlist: true, waitlist_only: true }]);
    const before = fake.methods().length;
    fake.returnSettings(() => Response.json(fake.currentSettings()));
    await click(retry);
    await vi.waitFor(() => expect(host).toHaveTextContent(opened));
    expect(fake.methods().slice(before)).toEqual([["GET", readSettings]]);
    expect(fake.writes).toHaveLength(1);
  });
});
