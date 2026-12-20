import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicationTerms, PublisherModeration } from "@/components/account/PublisherModeration";

const base = "/api/v1/browser/console/listing-reports";
const accountHint = "?account=qa-admin";
const queue = base + accountHint;
const listing = { id: "e351bb72-6cbd-4de5-8c01-65afb1b6ff99", target_type: "business", target_id: "1944a6d1-a00d-49b9-84b0-c480074e3f26", details: "Premier signalement", created_at: "2026-11-30" };
const publisher = { id: "9d1f72c0-4fdc-449d-a731-baf12d9665c7", target_type: "user", target_id: "e687bf7a-41a8-4ef5-80d5-204e37efb984", details: "Signalement d’éditeur encore ouvert", created_at: "2026-11-30" };
const hide = `${base}/${listing.id}/hide${accountHint}`;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let wasOnline: boolean;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  wasOnline = onlineManager.isOnline();
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  onlineManager.setOnline(wasOnline);
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mount(fetcher: (url: string, init: RequestInit) => Promise<Response>, content = <PublisherModeration userId="qa-admin" />) {
  const requests = vi.fn(fetcher);
  vi.stubGlobal("fetch", requests);
  await act(async () => root.render(
    <QueryClientProvider client={cache}>{content}</QueryClientProvider>,
  ));
  return () => requests.mock.calls.map(([url, options]) => [options.method, url]);
}

async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

describe("publisher terms after an administrator action", () => {
  const account = "qa-publisher";
  const key = ["publication-terms", account] as const;
  const route = "/api/v1/browser/me/publication-terms";
  const scopedRoute = route + "?account=" + account;
  const version = "2026-11-21";

  it.each([
    { code: 401, message: "Connexion requise" },
    { code: 403, message: "Publication suspendue" },
    { code: 409, message: "Session modifiée" },
  ])("does not conceal a current HTTP $code refusal behind previous acceptance or offer to retry it", async ({ code, message }) => {
    let failed = false;
    const requests = await mount(async (url, options) => {
      if (url !== scopedRoute || options.method !== "GET") throw new Error("Unexpected publication request");
      return failed ? Response.json({ error: message }, { status: code }) : Response.json({ version, accepted: true });
    }, <PublicationTerms userId={account} />);
    await vi.waitFor(() => expect(cache.getQueryData(key)).toEqual({ version, accepted: true }));
    expect(host).toBeEmptyDOMElement();

    failed = true;
    await act(async () => { await cache.invalidateQueries({ queryKey: key, exact: true }); });
    expect(cache.getQueryData(key)).toEqual({ version, accepted: true });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(message));
    expect(host.querySelector("button")).toBeNull();
    expect(requests()).toEqual([["GET", scopedRoute], ["GET", scopedRoute]]);
  });

  it.each([false, true])("retries only the same terms read after a 503 (prior acceptance: %s)", async previouslyAccepted => {
    let temporarilyDown = !previouslyAccepted;
    const requests = await mount(async (url, options) => {
      if (url !== scopedRoute || options.method !== "GET") throw new Error("Unexpected publication request");
      return temporarilyDown ? Response.json({ error: "Service temporairement indisponible" }, { status: 503 })
        : Response.json({ version, accepted: previouslyAccepted });
    }, <PublicationTerms userId={account} />);
    if (previouslyAccepted) {
      await vi.waitFor(() => expect(cache.getQueryData(key)).toEqual({ version, accepted: true }));
      expect(host).toBeEmptyDOMElement();
      temporarilyDown = true;
      await act(async () => { await cache.invalidateQueries({ queryKey: key, exact: true }); });
    }
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Service temporairement indisponible"));
    expect(host).not.toHaveTextContent("J’accepte les conditions de publication");

    temporarilyDown = false;
    await click("Réessayer les conditions");
    if (previouslyAccepted) await vi.waitFor(() => expect(host).toBeEmptyDOMElement());
    else await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    expect(requests()).toEqual(Array(previouslyAccepted ? 3 : 2).fill(["GET", scopedRoute]));
  });

  it("keeps consent with the displayed account when another tab signs in to a different account", async () => {
    const otherAccount = "qa-other-publisher";
    const acceptance = new Map([[account, false], [otherAccount, false]]);
    let cookieAccount = account;
    const requests = await mount(async (url, options) => {
      const requestUrl = new URL(url, "https://qmaps.ca");
      expect(requestUrl.pathname).toBe(route);
      const expected = requestUrl.searchParams.get("account");
      if (expected !== null && expected !== cookieAccount)
        return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (options.method === "PUT") acceptance.set(cookieAccount, true);
      return Response.json({ version, accepted: acceptance.get(cookieAccount) });
    }, <PublicationTerms userId={account} />);

    await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    cookieAccount = otherAccount;
    await click("J’accepte les conditions de publication");
    expect([...acceptance.values()]).toEqual([false, false]);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(host).not.toHaveTextContent("J’accepte les conditions de publication");
    expect(requests()).toEqual([["GET", scopedRoute], ["PUT", scopedRoute]]);
  });

  it("still offers acceptance when the current response allows it, then hides the panel after confirmation", async () => {
    let accepted = false;
    const requests = await mount(async (url, options) => {
      if (url !== scopedRoute) throw new Error("Unexpected publication request");
      if (options.method === "PUT") {
        expect(JSON.parse(String(options.body))).toEqual({ version });
        accepted = true;
      } else expect(options.method).toBe("GET");
      return Response.json({ version, accepted });
    }, <PublicationTerms userId={account} />);
    await vi.waitFor(() => expect(host.querySelector('a[href="/terms"]')).toHaveTextContent("Lire les conditions"));
    await click("J’accepte les conditions de publication");
    await vi.waitFor(() => expect(host).toBeEmptyDOMElement());
    expect(requests()).toEqual([["GET", scopedRoute], ["PUT", scopedRoute], ["GET", scopedRoute]]);
  });

  it("confirms accepted terms with a bound GET when the PUT response is unavailable", async () => {
    let accepted = false;
    const requests = await mount(async (url, options) => {
      expect(url).toBe(scopedRoute);
      if (options.method === "PUT") {
        expect(JSON.parse(String(options.body))).toEqual({ version });
        accepted = true;
        return Response.json({ error: "Service temporairement indisponible" }, { status: 503 });
      }
      expect(options.method).toBe("GET");
      return Response.json({ version, accepted });
    }, <PublicationTerms userId={account} />);

    await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    await click("J’accepte les conditions de publication");
    expect(accepted).toBe(true);
    await vi.waitFor(() => expect(requests()).toEqual([["GET", scopedRoute], ["PUT", scopedRoute], ["GET", scopedRoute]]));
    expect(host).toBeEmptyDOMElement();
  });

  it("starts the bounded initial read when the browser reports it is offline", async () => {
    vi.useFakeTimers();
    onlineManager.setOnline(false);
    let held: AbortSignal | null | undefined;
    const requests = await mount(async (url, options) => {
      expect([options.method, url]).toEqual(["GET", scopedRoute]);
      held = options.signal;
      return new Promise(() => {});
    }, <PublicationTerms userId={account} />);

    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(held?.aborted).toBe(true);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Délai de réponse dépassé.");
    expect(host.querySelector("button")).toHaveTextContent("Réessayer les conditions");
    expect(requests()).toEqual([["GET", scopedRoute]]);
  });

  it("checks the bound account even when the browser goes offline during the PUT", async () => {
    let accepted = false;
    const requests = await mount(async (url, options) => {
      expect(url).toBe(scopedRoute);
      if (options.method === "PUT") {
        accepted = true;
        onlineManager.setOnline(false);
        throw new TypeError("Connexion interrompue");
      }
      expect(options.method).toBe("GET");
      return Response.json({ version, accepted });
    }, <PublicationTerms userId={account} />);

    await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    await click("J’accepte les conditions de publication");
    await vi.waitFor(() => expect(requests()).toEqual([["GET", scopedRoute], ["PUT", scopedRoute], ["GET", scopedRoute]]));
    expect(host).toBeEmptyDOMElement();
  });

  it("reports the ambiguous write error if a fresh read still requires consent", async () => {
    const writeError = "Réponse à l’acceptation indisponible";
    const requests = await mount(async (url, options) => {
      expect(url).toBe(scopedRoute);
      if (options.method === "PUT") return Response.json({ error: writeError }, { status: 503 });
      return Response.json({ version, accepted: false });
    }, <PublicationTerms userId={account} />);

    await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    await click("J’accepte les conditions de publication");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(writeError));
    expect(host.querySelector("button")).toBeEnabled();
    expect(requests()).toEqual([["GET", scopedRoute], ["PUT", scopedRoute], ["GET", scopedRoute]]);
  });

  it("offers only a GET retry while the acceptance status is unverified", async () => {
    const writeError = "Réponse à l’acceptation indisponible";
    let reads = 0;
    const requests = await mount(async (url, options) => {
      expect(url).toBe(scopedRoute);
      if (options.method === "PUT") return Response.json({ error: writeError }, { status: 503 });
      ++reads;
      return Response.json({ version, accepted: reads === 2 ? "true" : reads === 3 });
    }, <PublicationTerms userId={account} />);

    await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    await click("J’accepte les conditions de publication");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Le statut des conditions de publication n’est pas confirmé."));
    expect(host).not.toHaveTextContent(writeError);
    expect(host).not.toHaveTextContent("J’accepte les conditions de publication");
    await click("Réessayer les conditions");
    await vi.waitFor(() => expect(host).toBeEmptyDOMElement());
    expect(requests()).toEqual([["GET", scopedRoute], ["PUT", scopedRoute], ["GET", scopedRoute], ["GET", scopedRoute]]);
  });

  it("keeps the verification on the original account if the session changes during an ambiguous write", async () => {
    const otherAccount = "qa-other-publisher";
    const acceptance = new Map([[account, false], [otherAccount, false]]);
    let cookieAccount = account;
    const requests = await mount(async (url, options) => {
      const requestUrl = new URL(url, "https://qmaps.ca");
      expect(requestUrl.pathname).toBe(route);
      if (requestUrl.searchParams.get("account") !== cookieAccount)
        return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (options.method === "PUT") {
        acceptance.set(cookieAccount, true);
        cookieAccount = otherAccount;
        return Response.json({ error: "Service temporairement indisponible" }, { status: 503 });
      }
      return Response.json({ version, accepted: acceptance.get(cookieAccount) });
    }, <PublicationTerms userId={account} />);

    await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    await click("J’accepte les conditions de publication");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(host.querySelector("button")).toBeNull();
    expect([...acceptance.values()]).toEqual([true, false]);
    expect(requests()).toEqual([["GET", scopedRoute], ["PUT", scopedRoute], ["GET", scopedRoute]]);
  });

  it.each([
    [400, "Version des conditions incorrecte"],
    [401, "Connexion requise"],
    [403, "Publication suspendue"],
  ])("preserves a definitive PUT refusal of %s", async (status, message) => {
    const requests = await mount(async (url, options) => {
      expect(url).toBe(scopedRoute);
      return options.method === "PUT" ? Response.json({ error: message }, { status })
        : Response.json({ version, accepted: false });
    }, <PublicationTerms userId={account} />);

    await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    await click("J’accepte les conditions de publication");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(message));
    expect(requests()).toEqual([["GET", scopedRoute], ["PUT", scopedRoute]]);
  });

  it("sends one acceptance and verifies it without using an earlier in-flight read", async () => {
    let reads = 0;
    let staleSignal: AbortSignal | null | undefined;
    let finishStale!: (response: Response) => void;
    const staleRead = new Promise<Response>(resolve => { finishStale = resolve; });
    const requests = await mount(async (url, options) => {
      expect(url).toBe(scopedRoute);
      if (options.method === "PUT") throw new TypeError("Connexion interrompue");
      ++reads;
      if (reads === 2) {
        staleSignal = options.signal;
        return staleRead;
      }
      return Response.json({ version, accepted: reads === 3 });
    }, <PublicationTerms userId={account} />);

    await vi.waitFor(() => expect(host).toHaveTextContent("J’accepte les conditions de publication"));
    await act(async () => { void cache.invalidateQueries({ queryKey: key, exact: true }); });
    await vi.waitFor(() => expect(staleSignal).toBeDefined());
    const accept = host.querySelector("button")!;
    await act(async () => {
      accept.click();
      accept.click();
    });
    await vi.waitFor(() => expect(host).toBeEmptyDOMElement());
    expect(staleSignal?.aborted).toBe(true);
    await act(async () => { finishStale(Response.json({ version, accepted: false })); });
    expect(host).toBeEmptyDOMElement();
    expect(requests()).toEqual([["GET", scopedRoute], ["GET", scopedRoute], ["PUT", scopedRoute], ["GET", scopedRoute]]);
  });
});

describe("admin moderation of listing reports", () => {
  const originName = "Consulter la fiche d’origine (nouvel onglet)";

  it("permet de relire la file exacte si son GET initial ne répond pas", async () => {
    vi.useFakeTimers();
    let held: AbortSignal | null | undefined;
    let reads = 0;
    const requests = await mount(async (url, options) => {
      expect([options.method, url]).toEqual(["GET", queue]);
      if (++reads === 1) {
        held = options.signal;
        return new Promise(() => {});
      }
      return Response.json([listing]);
    });
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(held?.aborted).toBe(true);
    expect(host).not.toHaveTextContent("Aucun signalement ouvert.");
    await click("Réessayer de charger les signalements");
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    expect(requests()).toEqual([["GET", queue], ["GET", queue]]);
  });

  it("conserve le reçu confirmé si la relecture de la file après classement se bloque", async () => {
    vi.useFakeTimers();
    let reads = 0;
    let held: AbortSignal | null | undefined;
    const dismiss = `${base}/${listing.id}/dismiss${accountHint}`;
    const receipt = `${base}/${listing.id}/receipt${accountHint}`;
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") {
        if (++reads === 1) return Response.json([listing, publisher]);
        if (reads === 2) {
          held = options.signal;
          return new Promise(() => {});
        }
        return Response.json([publisher]);
      }
      if (url === dismiss && options.method === "POST") return new Response(null, { status: 204 });
      if (url === receipt && options.method === "GET") return Response.json({
        account: "qa-admin", reportId: listing.id, decision: "dismiss", reviewedAt: "2026-12-15T20:00:00Z",
      });
      throw new Error("Unexpected moderation request");
    }, <PublisherModeration userId="qa-admin" receiptAvailable />);
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Classer sans action");
    await vi.waitFor(() => expect(host).toHaveTextContent("Classement confirmé par le reçu."));
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(held?.aborted).toBe(true);
    expect(host).toHaveTextContent("Classement confirmé par le reçu.");
    await click("Réessayer de charger les signalements");
    await vi.waitFor(() => expect(host).toHaveTextContent(publisher.details));
    expect(host).not.toHaveTextContent(listing.details);
    expect(requests()).toEqual([["GET", queue], ["POST", dismiss], ["GET", receipt], ["GET", queue], ["GET", queue]]);
  });

  it("maintient le refus si la relecture après confirmation de l’administrateur ne répond pas", async () => {
    vi.useFakeTimers();
    let reads = 0;
    let held: AbortSignal | null | undefined;
    const verifySession = vi.fn(async () => true);
    const requests = await mount(async (url, options) => {
      expect([options.method, url]).toEqual(["GET", queue]);
      switch (++reads) {
        case 1:
          return Response.json({ error: "Connexion requise" }, { status: 401 });
        case 2:
          held = options.signal;
          return new Promise(() => {});
        default:
          return Response.json([listing]);
      }
    }, <PublisherModeration userId="qa-admin" onVerifySession={verifySession} />);
    await vi.waitFor(() => expect(host).toHaveTextContent("Connexion requise"));
    await click("Vérifier ma connexion");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(held?.aborted).toBe(true);
    expect(host).toHaveTextContent("Impossible de vérifier la file de modération.");
    expect(host).not.toHaveTextContent(listing.details);
    await click("Vérifier ma connexion");
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    expect(verifySession).toHaveBeenCalledTimes(2);
    expect(requests()).toEqual([["GET", queue], ["GET", queue], ["GET", queue]]);
  });

  it("uses the saved origin for a publisher report without changing the direct business report link", async () => {
    const origin = "2d08ed5b-d599-49fe-a119-60386d88c0a4";
    const reports = [{ ...publisher, source_business_id: origin.toUpperCase() }, { ...listing, source_business_id: origin }];
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json(reports);
      throw new Error("Unexpected source-link request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(publisher.details));
    const [publisherRow, businessRow] = host.querySelectorAll("li");
    const link = publisherRow.querySelector("a");
    expect(link).toHaveAccessibleName(originName);
    expect(link).toHaveAttribute("href", `/business/${origin}?annuaire=qmaps`);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(businessRow.querySelector("a")).toHaveAttribute("href", `/business/${listing.target_id}?annuaire=qmaps`);
    expect(businessRow.querySelector("a")).toHaveAccessibleName("Consulter la fiche publique (nouvel onglet)");
    expect(requests()).toEqual([["GET", queue]]);
  });

  it.each([undefined, null, "https://example.invalid/commerce", `${listing.target_id}\n`, [listing.target_id]])(
    "does not invent a source link for absent or invalid origin %j", async origin => {
      const requests = await mount(async (url, options) => {
        if (url === queue && options.method === "GET") return Response.json([{ ...publisher, source_business_id: origin }]);
        throw new Error("Unexpected source-link request");
      });
      await vi.waitFor(() => expect(host).toHaveTextContent(publisher.details));
      expect(host).toHaveTextContent("Fiche d’origine non consignée.");
      expect(host.querySelector("li a")).toBeNull();
      expect(requests()).toEqual([["GET", queue]]);
    },
  );

  it("shows only the canonical public listing of a valid business report without leaving the queue", async () => {
    const invalid = { ...listing, id: "9a6778ce-6458-4d5a-8aa3-94179b238a03", target_id: "bad-id", details: "Signalement sans fiche identifiable" };
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json([listing, publisher, invalid]);
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    const [businessRow, publisherRow, invalidRow] = host.querySelectorAll("li");
    const publicListing = businessRow.querySelector("a");
    expect(publicListing).toHaveAccessibleName("Consulter la fiche publique (nouvel onglet)");
    expect(publicListing).toHaveAttribute("href", `/business/${listing.target_id}?annuaire=qmaps`);
    expect(publicListing).toHaveAttribute("target", "_blank");
    expect(publicListing).toHaveAttribute("rel", "noopener noreferrer");
    expect(publisherRow.querySelector("a")).toBeNull();
    expect(invalidRow.querySelector("a")).toBeNull();
    await click("Masquer la fiche");
    expect(businessRow).toHaveTextContent("La fiche sera retirée du catalogue");
    expect(businessRow.querySelector("a")).toBe(publicListing);
    expect(requests()).toEqual([["GET", queue]]);
  });

  it("drops a closed report after the server conflict and reloads the other open work without retrying the decision", async () => {
    let concurrentDecision = false;
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json(concurrentDecision ? [publisher] : [listing]);
      if (url === hide && options.method === "POST") {
        concurrentDecision = true;
        return Response.json({ error: "Signalement déjà traité" }, { status: 409 });
      }
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Masquer la fiche");
    await click("Confirmer");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Signalement déjà traité"));
    await vi.waitFor(() => expect(host).toHaveTextContent(publisher.details));
    expect(host).not.toHaveTextContent(listing.details);
    expect(host).not.toHaveTextContent("Confirmer");
    expect(requests()).toEqual([["GET", queue], ["POST", hide], ["GET", queue]]);
  });

  it.each([503, 408, 200])("refreshes without confirming or resending a decision after ambiguous HTTP %i", async status => {
    let committed = false;
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json(committed ? [publisher] : [listing, publisher]);
      if (url === hide && options.method === "POST") {
        committed = true;
        return Response.json(status === 200 ? { ok: true } : { error: "Reçu indisponible" }, { status });
      }
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Masquer la fiche");
    await click("Confirmer");
    await vi.waitFor(() => {
      expect(host.querySelector('[role="alert"]')).toHaveTextContent("La décision n’a pas été confirmée.");
      expect(host).not.toHaveTextContent(listing.details);
    });
    expect(host).toHaveTextContent(publisher.details);
    expect(host).not.toHaveTextContent("Confirmer");
    expect(requests()).toEqual([["GET", queue], ["POST", hide], ["GET", queue]]);
  });

  it("locks an unconfirmed decision until a successful read, then restores open work without a second POST", async () => {
    let reads = 0;
    const dismiss = `${base}/${listing.id}/dismiss${accountHint}`;
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") {
        reads++;
        if (reads === 2) return Response.json({ error: "File momentanément inaccessible" }, { status: 503 });
        return Response.json([listing]);
      }
      if (url === dismiss && options.method === "POST") throw new TypeError("Failed to fetch");
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Classer sans action");
    await vi.waitFor(() => expect(host).toHaveTextContent("File momentanément inaccessible"));
    expect(host).not.toHaveTextContent("Classer sans action");
    await click("Réessayer de charger les signalements");
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    expect([...host.querySelectorAll("button")].find(item => item.textContent === "Classer sans action")).toBeEnabled();
    expect(requests()).toEqual([["GET", queue], ["POST", dismiss], ["GET", queue], ["GET", queue]]);
  });

  it("preserves the receipt-confirmed decision and refreshes once after HTTP 204", async () => {
    let committed = false;
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json(committed ? [] : [listing]);
      if (url === hide && options.method === "POST") {
        committed = true;
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Masquer la fiche");
    await click("Confirmer");
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun signalement ouvert."));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(requests()).toEqual([["GET", queue], ["POST", hide], ["GET", queue]]);
  });

  it("locks the previous administrator's report after a session change instead of replaying the decision", async () => {
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json([listing]);
      if (url === hide && options.method === "POST") return Response.json({ error: "Session modifiée" }, { status: 409 });
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Masquer la fiche");
    await click("Confirmer");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée");
    expect(host).not.toHaveTextContent("Confirmer");
    expect(host).not.toHaveTextContent("Masquer la fiche");
    expect(host).not.toHaveTextContent(listing.details);
    expect(requests()).toEqual([["GET", queue], ["POST", hide]]);
  });

  it("does not turn an authorization refusal into a completed decision", async () => {
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json([listing]);
      if (url === hide && options.method === "POST") return Response.json({ error: "Accès propriétaire requis" }, { status: 403 });
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Masquer la fiche");
    await click("Confirmer");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Accès propriétaire requis");
    expect(host).not.toHaveTextContent(listing.details);
    expect(requests()).toEqual([["GET", queue], ["POST", hide]]);
  });

  it("allows a failed display to retry the read without making a moderation decision", async () => {
    let failed = false;
    const requests = await mount(async (url, options) => {
      if (url !== queue || options.method !== "GET") throw new Error("Unexpected moderation request");
      if (failed) return Response.json([publisher]);
      failed = true;
      return Response.json({ error: "Service indisponible" }, { status: 503 });
    });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Service indisponible"));
    await click("Réessayer de charger les signalements");
    await vi.waitFor(() => expect(host).toHaveTextContent(publisher.details));
    expect(requests()).toEqual([["GET", queue], ["GET", queue]]);
  });
});

describe("private receipt of my listing moderation decision", () => {
  const reportReceipt = `${base}/${listing.id}/receipt${accountHint}`;
  const dismiss = `${base}/${listing.id}/dismiss${accountHint}`;
  const recorded = { account: "qa-admin", reportId: listing.id, decision: "dismiss", reviewedAt: "2026-12-10T20:58:00.000Z" };
  const feature = <PublisherModeration userId="qa-admin" receiptAvailable />;
  const failure = (status: number, error: string) => Response.json({ error }, { status });

  it.each([204, 503])("confirms only by an exact GET and never replays the POST (status %i)", async status => {
    let committed = false;
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json(committed ? [publisher] : [listing, publisher]);
      if (url === dismiss && options.method === "POST") {
        committed = true;
        return status === 204 ? new Response(null, { status }) : failure(status, "Réponse perdue");
      }
      if (url === reportReceipt && options.method === "GET") return Response.json(recorded);
      throw new Error("Unexpected moderation request");
    }, feature);
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Classer sans action");
    await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Classement confirmé par le reçu."));
    expect(host).not.toHaveTextContent(listing.details);
    expect(host).toHaveTextContent(publisher.details);
    expect(requests()).toEqual([["GET", queue], ["POST", dismiss], ["GET", reportReceipt], ["GET", queue]]);
  });

  it.each([{ ...recorded, account: "qa-other" }, { ...recorded, reportId: publisher.id },
    { ...recorded, decision: "hide" }, { ...recorded, reviewedAt: "invalide" }])(
    "does not confirm a mismatched or malformed receipt (%j)", async wrong => {
      let committed = false;
      let read = 0;
      const requests = await mount(async (url, options) => {
        if (url === queue && options.method === "GET") return Response.json(committed ? [] : [listing]);
        if (url === dismiss && options.method === "POST") { committed = true; return failure(503, "Réponse perdue"); }
        if (url === reportReceipt && options.method === "GET") return Response.json(++read === 1 ? wrong : recorded);
        throw new Error("Unexpected moderation request");
      }, feature);
      await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
      await click("Classer sans action");
      expect(host).toHaveTextContent("La décision n’a pas été confirmée.");
      expect(host).not.toHaveTextContent("Classement confirmé");
      await click("Relire le reçu du signalement");
      expect(host).toHaveTextContent("Classement confirmé par le reçu.");
      expect(requests().filter(([method]) => method === "POST")).toEqual([["POST", dismiss]]);
      expect(requests().filter(([, url]) => url === reportReceipt)).toEqual([["GET", reportReceipt], ["GET", reportReceipt]]);
    });

  it("keeps the receipt private until the same admin has verified a session refusal", async () => {
    let committed = false;
    let receiptReads = 0;
    const verify = vi.fn<(signal: AbortSignal) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json(committed ? [] : [listing]);
      if (url === dismiss && options.method === "POST") { committed = true; return failure(503, "Réponse perdue"); }
      if (url === reportReceipt && options.method === "GET")
        return ++receiptReads === 1 ? failure(409, "Session modifiée") : Response.json(recorded);
      throw new Error("Unexpected moderation request");
    }, <PublisherModeration userId="qa-admin" receiptAvailable onVerifySession={verify} />);
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Classer sans action");
    expect(host).toHaveTextContent("Session modifiée");
    expect(host).not.toHaveTextContent(listing.details);
    expect(host).not.toHaveTextContent("Relire le reçu du signalement");
    await click("Vérifier ma connexion");
    expect(receiptReads).toBe(1);
    await click("Vérifier ma connexion");
    await click("Relire le reçu du signalement");
    expect(host).toHaveTextContent("Classement confirmé par le reçu.");
    expect(requests().filter(([method]) => method === "POST")).toEqual([["POST", dismiss]]);
  });
});
