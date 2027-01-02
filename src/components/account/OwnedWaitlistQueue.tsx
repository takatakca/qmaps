import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

type ActiveStatus = "pending" | "accepted";
type NextStatus = "accepted" | "declined" | "completed" | "cancelled";
type RequestStatus = ActiveStatus | NextStatus;
type QueueRequest = { id: string; guest_name: string; party_size: number; status: ActiveStatus; created_at: string };
type QueuePage = { requests: QueueRequest[]; nextCursor: string | null };
type Feedback = { text: string; failed?: boolean };
const actions = {
  pending: [{ to: "accepted", label: "Accepter" }, { to: "declined", label: "Refuser" }],
  accepted: [{ to: "completed", label: "Terminer" }, { to: "cancelled", label: "Annuler" }],
} as const;
const idFormat = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const cursorFormat = /^[A-Za-z0-9_-]{1,160}$/;
const statusText: Record<RequestStatus, string> = {
  pending: "en attente", accepted: "acceptée", declined: "refusée", completed: "terminée", cancelled: "annulée",
};
const isStatus = (value: unknown): value is RequestStatus =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(statusText, value);
const requestTime = new Intl.DateTimeFormat("fr-CA", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto",
});

function requiresAccessCheck(error: unknown, operation: "page" | "decision" | "status") {
  if (!(error instanceof QmapsRequestError)) return false;
  // A missing individual receipt can also indicate an older API.
  if (error.status === 404) return operation !== "status";
  return [401, 403, 409].includes(error.status);
}

function validGuestName(value: unknown) {
  if (typeof value !== "string") return false;
  // The stored constraint counts code points after trimming ordinary spaces.
  const name = value.replace(/^ +| +$/g, "");
  return name.trim().length > 0 && Array.from(name).length <= 80;
}

function confirmedPage(value: QueuePage): QueuePage {
  if (!value || (value.nextCursor !== null && (typeof value.nextCursor !== "string" || !cursorFormat.test(value.nextCursor)))
    || !Array.isArray(value.requests) || value.requests.length > 20
    || value.requests.some(row => !row || typeof row.id !== "string" || !idFormat.test(row.id)
      || !validGuestName(row.guest_name)
      || !Number.isInteger(row.party_size) || row.party_size < 1 || row.party_size > 30
      || (row.status !== "pending" && row.status !== "accepted")
      || typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at)))) {
    throw new Error("Unconfirmed native waitlist response");
  }
  return value;
}

type QueueProps = { place: string; viewer: string; onManagementMissing?: () => Promise<boolean> };

function mayHaveTransferred(error: unknown) {
  return error instanceof QmapsRequestError && (error.status === 403 || error.status === 404);
}

function OwnerQueue({ place, viewer, onManagementMissing }: QueueProps) {
  const cache = useQueryClient();
  const heading = useId();
  const panel = useId();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<(string | null)[]>([null]);
  const [working, setWorking] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [needsAccessCheck, setNeedsAccessCheck] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<QueueRequest[]>([]);
  const [verifiedStatuses, setVerifiedStatuses] = useState(() => new Map<string, NextStatus>());
  const changing = useRef(false);
  const lifetime = useRef<AbortController>();
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const path = "places/" + encodeURIComponent(place) + "/waitlist/queue";
  const account = new URLSearchParams({ account: viewer });
  const cursor = history[history.length - 1];
  const params = new URLSearchParams(account);
  if (cursor !== null) params.set("after", cursor);
  const queryKey = ["qmaps-owned-waitlist", viewer, place, cursor] as const;
  const query = useQuery({
    queryKey,
    enabled: open,
    retry: false,
    gcTime: 0,
    networkMode: "always",
    queryFn: async ({ signal }) => {
      try {
        const page = confirmedPage(await withOwnedRequestDeadline(signal,
          bounded => ownedApi<QueuePage>(path + "?" + params, "GET", undefined, bounded),
        ));
        // Only a fresh, authorized page can restore private details after a refusal.
        if (!signal.aborted) setNeedsAccessCheck(false);
        return page;
      } catch (error) {
        if (!signal.aborted && requiresAccessCheck(error, "page")) {
          setNeedsAccessCheck(true);
          if (mayHaveTransferred(error)) await onManagementMissing?.();
        }
        throw error;
      }
    },
  });
  const unavailable = query.error instanceof QmapsRequestError && query.error.status === 404;
  const blocked = working || query.isFetching;
  const previous = history.length > 1;
  const next = query.isSuccess && query.data.nextCursor !== null && !history.includes(query.data.nextCursor)
    ? query.data.nextCursor : null;
  // A page can still show the earlier status after an exact receipt. Apply the
  // verified status only to rows already on the page and leave its cursor alone.
  const requests = query.data?.requests.flatMap(row => {
    const verified = verifiedStatuses.get(row.id);
    if (verified === undefined) return [row];
    return verified === "accepted" ? [{ ...row, status: verified }] : [];
  }) ?? [];

  function rememberVerified(id: string, status: RequestStatus) {
    if (status !== "pending") setVerifiedStatuses(current => new Map(current).set(id, status));
  }

  async function transition(row: QueueRequest, to: NextStatus) {
    if (changing.current || blocked || needsAccessCheck || !open || !query.isSuccess || unconfirmed.some(item => item.id === row.id) ||
      !requests.some(
      current => current.id === row.id && current.status === row.status,
    ) || !actions[row.status].some(action => action.to === to)) return;

    changing.current = true;
    setWorking(true);
    setFeedback(null);
    let refreshQueue = true;
    const scope = lifetime.current?.signal;
    try {
      const receipt = await withOwnedRequestDeadline(scope, signal => ownedApi<{ id: string; status: NextStatus }>(
        path + "/" + encodeURIComponent(row.id) + "?" + account, "PATCH", { from: row.status, to }, signal,
      ));
      if (receipt?.id !== row.id || receipt.status !== to) throw new Error("Unconfirmed transition");
      rememberVerified(row.id, to);
      setFeedback({ text: "La demande a été mise à jour." });
    } catch (error) {
      if (scope?.aborted) return;
      if (error instanceof QmapsRequestError && error.status === 503 && error.code === "waitlist_decision_not_attempted") {
        refreshQueue = false;
        setFeedback({ failed: true, text: "La décision n’a pas été enregistrée. Vous pouvez réessayer." });
        return;
      }
      if (requiresAccessCheck(error, "decision")) setNeedsAccessCheck(true);
      if (mayHaveTransferred(error) && onManagementMissing) {
        // A missing request alone is not proof that the entire listing changed hands.
        refreshQueue = false;
        setFeedback({ failed: true, text: "Décision refusée. Rechargez les demandes avant de réessayer." });
        await cache.cancelQueries({ queryKey, exact: true });
        if (!scope?.aborted) await onManagementMissing();
        return;
      }
      if (!(error instanceof QmapsRequestError) || error.status === 408 || error.status === 409 || error.status >= 500)
        setUnconfirmed(items => [...items, row]);
      setFeedback({ failed: true, text: error instanceof QmapsRequestError && error.status === 409
        ? "La demande ou la session a changé. Vérifiez son état avant de réessayer."
        : "La mise à jour n’a pas pu être confirmée. Vérifiez l’état de la demande avant de réessayer." });
    } finally {
      // Confirmations are independent of a subsequent read. Never resend the PATCH.
      if (refreshQueue && !scope?.aborted) {
        await cache.cancelQueries({ queryKey, exact: true });
        await cache.invalidateQueries({ queryKey, exact: true });
      }
      changing.current = false;
      setWorking(false);
    }
  }

  async function verifyStatus(id: string) {
    if (changing.current || blocked || needsAccessCheck || !open || !unconfirmed.some(item => item.id === id)) return;
    changing.current = true;
    setWorking(true);
    const scope = lifetime.current?.signal;
    try {
      const state = await withOwnedRequestDeadline(scope, signal => ownedApi<{ id?: unknown; status?: unknown }>(
        path + "/" + encodeURIComponent(id) + "?" + account, "GET", undefined, signal,
      ));
      if (state?.id !== id || !isStatus(state.status))
        throw new Error("Unconfirmed waitlist status");
      const verified = state.status;
      rememberVerified(id, verified);
      // This read verifies the current state, not who made the decision.
      setFeedback({ text: "La demande est actuellement " + statusText[verified] + "." });
      setUnconfirmed(items => items.filter(item => item.id !== id));
    } catch (error) {
      if (scope?.aborted) return;
      if (requiresAccessCheck(error, "status") || (onManagementMissing && mayHaveTransferred(error))) {
        setNeedsAccessCheck(true);
        await cache.cancelQueries({ queryKey, exact: true });
        if (!scope?.aborted && mayHaveTransferred(error)) await onManagementMissing?.();
      }
      setFeedback({ failed: true, text: "Impossible de vérifier l’état de cette demande. Aucun nouvel envoi n’a été effectué." });
    } finally {
      changing.current = false;
      setWorking(false);
    }
  }

  function changePage(direction: "previous" | "next") {
    if (blocked || changing.current) return;
    if (direction === "previous" && previous) setHistory(current => current === history ? current.slice(0, -1) : current);
    else if (direction === "next" && next !== null) setHistory(current => current === history ? [...current, next] : current);
    else return;
    setFeedback(null);
  }

  return <section className="space-y-3 rounded-lg border p-4" aria-labelledby={heading}>
    <h3 className="font-semibold" id={heading}>Demandes de liste d’attente</h3>
    <Button type="button" variant="outline" aria-expanded={open} aria-controls={panel} disabled={working}
      onClick={() => { if (!changing.current) setOpen(!open); }}>
      {open ? "Masquer la liste d’attente" : "Ouvrir la liste d’attente"}
    </Button>
    <div id={panel} hidden={!open} className="space-y-3" aria-busy={open && blocked}>
      {open && <>
        {feedback && <p role={feedback.failed ? "alert" : "status"}>{feedback.text}</p>}
        {!needsAccessCheck && unconfirmed.length > 0 && <ul className="space-y-2" aria-label="Demandes à vérifier">
          {unconfirmed.map(row => <li key={row.id} className="space-y-1">
            <p className="text-sm">{row.guest_name} · <time dateTime={row.created_at}>{requestTime.format(new Date(row.created_at))}</time></p>
            <Button type="button" variant="outline" disabled={blocked}
              aria-label={unconfirmed.length > 1 ? "Vérifier l’état de la demande de " + row.guest_name : undefined}
              onClick={() => void verifyStatus(row.id)}>
              Vérifier l’état de la demande
            </Button>
          </li>)}
        </ul>}
        {query.isPending || query.isFetching ? <p role="status">Chargement des demandes…</p>
          : query.isError || needsAccessCheck ? <div className="space-y-2">
            <p role="alert">{unavailable ? "La file native n’est pas disponible pour cette fiche."
              : "Impossible de charger les demandes de liste d’attente."}</p>
            <Button type="button" variant="outline" disabled={working} onClick={() => void query.refetch()}>
              Recharger les demandes
            </Button>
          </div> : <>
            {requests.length === 0 ? <p>Aucune demande en cours sur cette page.</p>
              : <ul className="space-y-2">
                {requests.map(row => <li key={row.id} className="space-y-2 rounded border p-3">
                  <h4 className="font-medium">{row.guest_name}</h4>
                  <p>{row.party_size} {row.party_size === 1 ? "personne" : "personnes"} · {row.status === "pending" ? "En attente" : "Acceptée"}</p>
                  <p className="text-sm text-muted-foreground">Demande du <time dateTime={row.created_at}>{requestTime.format(new Date(row.created_at))}</time></p>
                  <div className="flex flex-wrap gap-2">
                    {actions[row.status].map(action => <Button type="button" key={action.to} variant="outline" disabled={blocked || unconfirmed.some(item => item.id === row.id)}
                      aria-label={action.label + " la demande de " + row.guest_name} onClick={() => void transition(row, action.to)}>
                      {action.label}
                    </Button>)}
                  </div>
                </li>)}
              </ul>}
          </>}
        {!needsAccessCheck && (previous || next !== null) && <nav className="flex gap-2" aria-label="Pages des demandes">
          <Button type="button" variant="outline" disabled={blocked || !previous} onClick={() => changePage("previous")}>Précédent</Button>
          <Button type="button" variant="outline" disabled={blocked || next === null}
            onClick={() => changePage("next")}>Suivant</Button>
        </nav>}
      </>}
    </div>
  </section>;
}

export default function OwnedWaitlistQueue(props: QueueProps) {
  return <OwnerQueue key={`${props.viewer}:${props.place}`} {...props} />;
}
