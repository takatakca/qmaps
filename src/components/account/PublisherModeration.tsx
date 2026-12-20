import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ownedApi, ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";
import { isModerationAccessRefusal, useModerationQueue } from "@/hooks/useModerationQueue";
import { ownedListingUrl } from "@/lib/ownedRoutes";

function canVerifyPublicationTerms(error: Error) {
  return !(error instanceof QmapsRequestError) ||
    error.status === 408 || error.status === 429 || error.status >= 500;
}

export function PublicationTerms({ userId }: { userId: string }) {
  const path = "me/publication-terms?account=" + encodeURIComponent(userId);
  const query = useQuery({
    queryKey: ["publication-terms", userId],
    queryFn: async ({ signal }) => {
      const status = await ownedApiWithDeadline<{ version: string; accepted: boolean }>(path, signal);
      if (!status || typeof status.version !== "string" || !status.version ||
          typeof status.accepted !== "boolean") {
        throw new Error("Le statut des conditions de publication n’est pas confirmé.");
      }
      return status;
    },
    networkMode: "always",
    retry: false,
  });
  const [error, setError] = useState<Error | null>(null);
  const sessionChanged = error instanceof QmapsRequestError && error.status === 409;
  const [busy, setBusy] = useState(false);
  const submission = useRef<AbortController | null>(null);
  useEffect(() => () => submission.current?.abort(), []);

  async function accept() {
    if (submission.current || !query.isSuccess || query.data.accepted || sessionChanged) return;
    const operation = new AbortController();
    submission.current = operation;
    setBusy(true);
    setError(null);
    try {
      let failure: Error | null = null;
      try {
        await ownedApiWithDeadline(path, operation.signal, "PUT", { version: query.data.version });
      } catch (e) {
        failure = e instanceof Error ? e : new Error("Action impossible");
      }
      if (operation.signal.aborted) return;
      // A lost response can follow a committed acceptance. Check the bound account without replaying the PUT.
      if (!failure || canVerifyPublicationTerms(failure)) await query.refetch();
      if (!operation.signal.aborted) setError(failure);
    } finally {
      submission.current = null;
      if (!operation.signal.aborted) setBusy(false);
    }
  }
  // A failed refetch can keep previously accepted data in the cache.
  if (query.isPending || (query.isSuccess && query.data.accepted)) return null;
  return (
    <section className="space-y-2 rounded-lg border p-4">
      {query.error ? (
        <>
          <p role="alert">{query.error.message}</p>
          {canVerifyPublicationTerms(query.error) && <Button type="button" variant="outline" disabled={query.isFetching || busy}
            onClick={() => void query.refetch()}>
            Réessayer les conditions
          </Button>}
        </>
      ) : (
        <>
          <a
            className="underline"
            href="/terms"
            target="_blank"
            rel="noreferrer"
          >
            Lire les conditions de publication QMAPS
          </a>
          {!sessionChanged && (
            <div>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void accept()}
              >
                J’accepte les conditions de publication
              </Button>
            </div>
          )}
        </>
      )}
      {!query.error && error && <p role="alert">{error.message}</p>}
    </section>
  );
}
type Report = {
  id: string;
  target_type: "user" | "business";
  target_id: string;
  source_business_id?: string | null;
  details: string;
  created_at: string;
};
const listingId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function PublisherSource({ listing }: { listing?: string | null }) {
  if (typeof listing !== "string" || listing.length !== 36 || !listingId.test(listing)) {
    return <p className="text-sm text-muted-foreground">Fiche d’origine non consignée.</p>;
  }
  return <a className="block w-fit text-sm text-primary underline" href={ownedListingUrl(listing.toLowerCase())}
    target="_blank" rel="noopener noreferrer">
    Consulter la fiche d’origine (nouvel onglet)
  </a>;
}

const reportRoute = "console/listing-reports";
const decisionUnconfirmed = "La décision n’a pas été confirmée. Vérifiez la file avant de réessayer.";
type ReportDecision = "hide" | "dismiss";
type ReportAttempt = { reportId: string; decision: ReportDecision };
type ReportReceipt = ReportAttempt & { reviewedAt: string };
const ReportAttemptContext = createContext<[ReportAttempt | null, (attempt: ReportAttempt | null) => void] | null>(null);
const reviewedTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

export function OwnedReportReceiptScope({ children }: { children: ReactNode }) {
  const attempt = useState<ReportAttempt | null>(null);
  return <ReportAttemptContext.Provider value={attempt}>{children}</ReportAttemptContext.Provider>;
}

function exactReportReceipt(value: unknown, admin: string, intended: ReportAttempt): ReportReceipt {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(decisionUnconfirmed);
  const row = value as Record<string, unknown>;
  if (row.account !== admin || row.reportId !== intended.reportId || row.decision !== intended.decision ||
    typeof row.reviewedAt !== "string" || !reviewedTime.test(row.reviewedAt) || !Number.isFinite(Date.parse(row.reviewedAt)))
    throw new Error(decisionUnconfirmed);
  return { ...intended, reviewedAt: row.reviewedAt };
}

async function bounded<T>(signal: AbortSignal, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (signal.aborted) throw new Error(decisionUnconfirmed);
  const internal = new AbortController();
  const abort = () => internal.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 8000);
  try {
    const value = await request(internal.signal);
    if (internal.signal.aborted) throw new Error(decisionUnconfirmed);
    return value;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export function PublisherModeration({ userId, onVerifySession, receiptAvailable = false }: {
  userId: string; onVerifySession?: (signal: AbortSignal) => Promise<boolean>; receiptAvailable?: boolean;
}) {
  const account = "?" + new URLSearchParams({ account: userId });
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [confirm, setConfirm] = useState("");
  const localAttempt = useState<ReportAttempt | null>(null);
  const [pendingReceipt, setPendingReceipt] = useContext(ReportAttemptContext) ?? localAttempt;
  const [receipt, setReceipt] = useState<ReportReceipt | null>(null);
  const submission = useRef<AbortController | null>(null);
  useEffect(() => () => { const old = submission.current; submission.current = null; old?.abort(); }, []);
  const access = useModerationQueue({
    userId, name: "listing-reports", onVerifySession,
    onRefused: () => { setConfirm(""); setReceipt(null); }, onRecovered: () => setError(""),
    read: async signal => {
      const rows = await ownedApiWithDeadline<Report[]>(reportRoute + account, signal);
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" || !row.id ||
          !["user", "business"].includes(row.target_type) || typeof row.target_id !== "string" ||
          typeof row.details !== "string" || typeof row.created_at !== "string")) {
        throw new Error("La file des signalements n’a pas pu être vérifiée.");
      }
      return rows;
    },
  });
  const query = access.query;
  const locked = busy || !!pendingReceipt || query.fetchStatus !== "idle" || !!access.refusal;

  function run(task: (signal: AbortSignal) => Promise<void>) {
    if (submission.current || access.refusal) return;
    const controller = new AbortController();
    submission.current = controller;
    setBusy(true);
    setError("");
    void task(controller.signal).catch(() => {
      if (!controller.signal.aborted) setError(decisionUnconfirmed);
    }).finally(() => {
      if (submission.current === controller) { submission.current = null; setBusy(false); }
    });
  }

  // Read only the private receipt for this administrator, report and decision.
  // A different reviewer can close an item without confirming this attempt.
  async function readReceipt(attempt: ReportAttempt, signal: AbortSignal) {
    try {
      const value = await bounded(signal, source => ownedApi<unknown>(
        `${reportRoute}/${encodeURIComponent(attempt.reportId)}/receipt${account}`, "GET", undefined, source));
      if (signal.aborted) return false;
      setReceipt(exactReportReceipt(value, userId, attempt));
      setPendingReceipt(null);
      return true;
    } catch (e) {
      if (signal.aborted) return false;
      if (isModerationAccessRefusal(e)) {
        access.refuse(e);
        return false;
      }
      setError(decisionUnconfirmed);
      return true;
    }
  }

  function decide(id: string, action: ReportDecision) {
    if (submission.current || locked || !query.isSuccess || !query.data.some(row => row.id === id) ||
        (receiptAvailable && (id.length !== 36 || !listingId.test(id))) || (action === "hide" && confirm !== id)) return;
    const intended = { reportId: id, decision: action };
    setReceipt(null);
    run(async signal => {
      // Navigation can abort the response after the server records the decision.
      if (receiptAvailable) setPendingReceipt(intended);
      try {
        const result = await bounded(signal, source => ownedApi<unknown>(
          `${reportRoute}/${encodeURIComponent(id)}/${action}${account}`, "POST", undefined, source));
        if (signal.aborted) return;
        // Keep compatibility with the prior API's HTTP 204 response.
        if (result !== undefined) throw new Error(decisionUnconfirmed);
      } catch (e) {
        if (signal.aborted) return;
        setConfirm("");
        if (isModerationAccessRefusal(e)) return access.refuse(e);
        if (!(e instanceof QmapsRequestError) || [404, 408, 409, 429].includes(e.status) || e.status >= 500) {
          if (!receiptAvailable) setError(e instanceof QmapsRequestError && e.status === 409 ? e.message : decisionUnconfirmed);
        } else {
          if (receiptAvailable) setPendingReceipt(null);
          setError(e.message);
          return;
        }
      }
      setConfirm("");
      if (receiptAvailable && !(await readReceipt(intended, signal))) return;
      if (!signal.aborted) await query.refetch();
    });
  }

  function retryReceipt() {
    if (!receiptAvailable || !pendingReceipt) return;
    const attempt = pendingReceipt;
    run(async signal => {
      if (await readReceipt(attempt, signal) && !signal.aborted) await query.refetch();
    });
  }

  function returnToQueue() {
    // Refresh before allowing another explicit decision on open work.
    run(async signal => {
      if (signal.aborted) return;
      setPendingReceipt(null);
      await query.refetch();
    });
  }
  return (
    <section className="space-y-2">
      <h3 className="text-xl font-semibold">
        Signalements des fiches et des éditeurs
      </h3>
      {access.refusal ? <div className="space-y-2">
        <p role="alert">{access.recoveryError || access.refusal.message}</p>
        {onVerifySession && <Button type="button" variant="outline" disabled={busy || access.verifying}
          aria-label="Vérifier ma connexion pour les signalements des fiches et des éditeurs"
          onClick={() => void access.verifyAccess()}>Vérifier ma connexion</Button>}
      </div> : query.isPending ? (
        <p>Chargement…</p>
      ) : query.isError ? (
        <div className="space-y-2">
          <p role="alert">{query.error.message}</p>
          <Button variant="outline" disabled={locked} onClick={() => void query.refetch()}>
            Réessayer de charger les signalements
          </Button>
        </div>
      ) : query.data.length === 0 ? (
        <p>Aucun signalement ouvert.</p>
      ) : (
        <ul className="space-y-2">
          {query.data.map((r) => (
            <li key={r.id} className="space-y-2 rounded border p-3">
              <p>
                {r.target_type === "business" ? "Fiche" : "Éditeur"} ·{" "}
                {r.target_id}
              </p>
              <p>{r.details}</p>
              {r.target_type === "business" && listingId.test(r.target_id) && (
                <a className="block w-fit text-sm text-primary underline" href={ownedListingUrl(r.target_id)}
                  target="_blank" rel="noopener noreferrer">
                  Consulter la fiche publique (nouvel onglet)
                </a>
              )}
              {r.target_type === "user" && <PublisherSource listing={r.source_business_id} />}
              <Button
                disabled={locked}
                variant="outline"
                onClick={() => void decide(r.id, "dismiss")}
              >
                Classer sans action
              </Button>
              {confirm === r.id ? (
                <>
                  <p>
                    {r.target_type === "user"
                      ? "Les fiches de cet éditeur seront masquées et ses publications suspendues."
                      : "La fiche sera retirée du catalogue."}
                  </p>
                  <Button
                    disabled={locked}
                    variant="destructive"
                    onClick={() => void decide(r.id, "hide")}
                  >
                    Confirmer
                  </Button>
                  <Button variant="outline" disabled={locked} onClick={() => setConfirm("")}>
                    Annuler
                  </Button>
                </>
              ) : (
                <Button
                  disabled={locked}
                  variant="outline"
                  onClick={() => setConfirm(r.id)}
                >
                  {r.target_type === "business"
                    ? "Masquer la fiche"
                    : "Suspendre les publications"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!access.refusal && error && <p role="alert">{error}</p>}
      {!access.refusal && pendingReceipt && <div className="flex flex-wrap gap-2">
        {!busy && !error && <p role="status" className="w-full">{decisionUnconfirmed}</p>}
        {receiptAvailable && <Button type="button" variant="outline" disabled={busy} onClick={retryReceipt}>
          Relire le reçu du signalement
        </Button>}
        <Button type="button" variant="ghost" disabled={busy} onClick={returnToQueue}>
          Revenir à la file sans confirmer
        </Button>
      </div>}
      {!access.refusal && receiptAvailable && receipt && <p role="status">
        {receipt.decision === "dismiss" ? "Classement confirmé par le reçu." : "Masquage confirmé par le reçu."}{" "}
        <time dateTime={receipt.reviewedAt}>{new Date(receipt.reviewedAt).toLocaleString("fr-CA")}</time>
      </p>}
    </section>
  );
}
