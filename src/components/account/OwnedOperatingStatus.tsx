import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { STATUS_LABELS } from "@/lib/businessStatus";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

const states = ["open", "temporarily_closed", "seasonal"] as const;
type Status = (typeof states)[number];
type Revision = { status: Status; isOpen: boolean | null };
type Attempt = { expected: Revision; status: Status; conflict?: true };
const conflictMessage = "Le statut d’activité a changé depuis sa lecture";
const uncertain = "Le statut demandé n’a pas été confirmé.";
const label = (status: Status) => status === "open" ? "En activité selon les horaires" : STATUS_LABELS[status].label;
const isRefused = (error: unknown) => error instanceof QmapsRequestError && ([401, 403].includes(error.status) ||
  (error.status === 409 && error.message === "Session modifiée"));
const equal = (a: Revision, b: Revision) => a.status === b.status && a.isOpen === b.isOpen;

function verify(value: unknown, account: string, place: string): Revision {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Statut d’activité non vérifié.");
  const row = value as Record<string, unknown>;
  const status = states.find(state => state === row.status);
  if (row.account !== account || row.placeId !== place || !status ||
      (row.isOpen !== null && typeof row.isOpen !== "boolean")) throw new Error("Statut d’activité non vérifié.");
  return { status, isOpen: typeof row.isOpen === "boolean" ? row.isOpen : null };
}

async function capped<T>(outer: AbortSignal, work: (signal: AbortSignal) => Promise<T>) {
  const inner = new AbortController();
  const abort = () => inner.abort();
  outer.addEventListener("abort", abort, { once: true });
  if (outer.aborted) abort();
  const deadline = setTimeout(abort, 8000);
  try {
    const value = await work(inner.signal);
    if (inner.signal.aborted) throw new Error("Délai de réponse dépassé.");
    return value;
  } finally {
    clearTimeout(deadline);
    outer.removeEventListener("abort", abort);
  }
}

export default function OwnedOperatingStatus({ place, viewer, disabled, onManagementMissing }: {
  place: string; viewer: string; disabled: boolean; onManagementMissing: () => Promise<boolean>;
}) {
  const endpoint = `places/${encodeURIComponent(place)}/operating-status?${new URLSearchParams({ account: viewer })}`;
  const [baseline, setBaseline] = useState<Revision | null>(null);
  const [selection, setSelection] = useState<Status | null>(null);
  const [proposal, setProposal] = useState<Attempt | null>(null);
  const [awaiting, setAwaiting] = useState<Attempt | null>(null);
  const [changed, setChanged] = useState(false);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const work = useRef<AbortController | null>(null);
  const fetchStatus = useCallback(async (signal: AbortSignal) => verify(await capped(signal, bounded =>
    ownedApi<unknown>(endpoint, "GET", undefined, bounded)), viewer, place), [endpoint, viewer, place]);

  const loadError = useCallback((error: unknown) => {
    if (isRefused(error)) {
      setRefused(true);
      setProposal(null);
    } else {
      const missing = error instanceof QmapsRequestError && error.status === 404;
      if (missing) {
        setBaseline(null);
        void onManagementMissing();
      }
      setNotice({ ok: false, message: missing
        ? "Le statut d’activité n’est pas disponible pour cette fiche." : "Impossible de relire le statut d’activité." });
    }
  }, [onManagementMissing]);

  useEffect(() => {
    const controller = new AbortController();
    work.current = controller;
    setBusy(true);
    void fetchStatus(controller.signal).then(value => {
      if (!controller.signal.aborted) setBaseline(value);
    }, error => {
      if (!controller.signal.aborted) loadError(error);
    }).finally(() => {
      if (work.current === controller) { work.current = null; setBusy(false); }
    });
    return () => {
      work.current?.abort();
      work.current = null;
    };
  }, [fetchStatus, loadError]);

  function run(task: (signal: AbortSignal) => Promise<void>) {
    if (disabled || work.current) return;
    const controller = new AbortController();
    work.current = controller;
    setBusy(true);
    setNotice(null);
    void task(controller.signal).catch(error => {
      if (!controller.signal.aborted) loadError(error);
    }).finally(() => {
      if (work.current === controller) { work.current = null; setBusy(false); }
    });
  }

  function confirmResult(value: Revision, intent: Attempt, readBack: boolean) {
    if (value.status !== intent.status || value.isOpen !== (intent.status === "open")) return false;
    setBaseline(value);
    setSelection(null);
    setAwaiting(null);
    setChanged(false);
    setNotice({ ok: true, message: readBack ? "Le statut actuel correspond à votre choix." : "Statut d’activité enregistré." });
    return true;
  }

  async function reconcile(intent: Attempt, signal: AbortSignal) {
    try {
      const actual = await fetchStatus(signal);
      if (signal.aborted || confirmResult(actual, intent, true)) return;
      if (!intent.conflict && equal(actual, intent.expected)) {
        setBaseline(actual);
        setAwaiting(null);
        setNotice({ ok: false, message: "Le statut actuel est inchangé. Vous pouvez vérifier votre choix de nouveau." });
        return;
      }
      setNotice({ ok: false, message: uncertain });
      if (intent.conflict || actual.status !== intent.status) {
        setBaseline(actual);
        setAwaiting(null);
        setChanged(true);
      }
    } catch (error) {
      if (signal.aborted) return;
      if (isRefused(error) || (error instanceof QmapsRequestError && error.status === 404)) loadError(error);
      else setNotice({ ok: false, message: uncertain });
    }
  }

  function submit() {
    if (!proposal || awaiting || refused || changed || busy || disabled) return;
    const intent = proposal;
    run(async signal => {
      setProposal(null);
      try {
        const value = await capped(signal, bounded => ownedApi<unknown>(endpoint, "PUT",
          { expected: intent.expected, status: intent.status, confirmed: true }, bounded));
        if (signal.aborted || confirmResult(verify(value, viewer, place), intent, false)) return;
      } catch (error) {
        if (signal.aborted) return;
        if (isRefused(error)) { setAwaiting(intent); loadError(error); return; }
        if (error instanceof QmapsRequestError && error.status === 409 && error.message === conflictMessage) {
          const stale = { ...intent, conflict: true as const };
          setAwaiting(stale);
          await reconcile(stale, signal);
          return;
        }
        if (error instanceof QmapsRequestError && [400, 404, 422].includes(error.status)) {
          loadError(error);
          return;
        }
      }
      setAwaiting(intent);
      await reconcile(intent, signal);
    });
  }

  function reread() {
    run(async signal => {
      if (refused) {
        const account = await capped(signal, currentDirectoryAccount);
        if (signal.aborted) return;
        if (account !== viewer) {
          setNotice({ ok: false, message: "Reconnectez-vous au compte qui gère cette fiche avant de vérifier le statut." });
          return;
        }
        setRefused(false);
      }
      if (awaiting) await reconcile(awaiting, signal);
      else setBaseline(await fetchStatus(signal));
    });
  }

  const selected = selection ?? baseline?.status;
  const locked = busy || disabled || !!awaiting || changed;
  const canPrepare = !!baseline && !!selected && selected !== baseline.status && !locked;
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPrepare || !baseline || !selected) return;
    setNotice(null);
    setProposal({ expected: baseline, status: selected });
  }

  return <section className="space-y-3 rounded border p-3" aria-label="Statut d’activité">
    <h3 className="font-semibold">Statut d’activité</h3>
    {notice && <p role={notice.ok ? "status" : "alert"}>{notice.message}</p>}
    {refused ? <div className="space-y-2">
      <p role="alert">Vérifiez votre connexion pour relire le statut de cette fiche.</p>
      <Button type="button" variant="outline" disabled={busy || disabled} onClick={reread}>Vérifier ma connexion</Button>
    </div> : !baseline ? busy ? <p role="status">Vérification du statut…</p>
      : <Button type="button" variant="outline" disabled={disabled} onClick={reread}>Relire le statut</Button>
      : proposal ? <div className="space-y-2" role="group" aria-label="Vérifier le statut d’activité">
        <p>Statut actuel · {label(proposal.expected.status)}</p>
        <p>Nouveau statut · {label(proposal.status)}</p>
        <p>La fiche reste visible et les horaires sont conservés.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={locked} onClick={submit}>Confirmer le statut</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setProposal(null)}>Modifier mon choix</Button>
        </div>
      </div> : <>
        <p className="text-sm">Statut actuel · {label(baseline.status)}. Les horaires ne sont pas modifiés.</p>
        <form className="space-y-2" onSubmit={prepare}>
          <label className="block text-sm">État d’activité
            <select className="mt-1 block w-full rounded border bg-background p-2" value={selected} disabled={locked}
              onChange={event => { setSelection(states.find(item => item === event.target.value) ?? null); setNotice(null); }}>
              {states.map(item => <option key={item} value={item}>{label(item)}</option>)}
            </select>
          </label>
          <Button type="submit" disabled={!canPrepare}>Vérifier le statut</Button>
        </form>
        {awaiting && <Button type="button" variant="outline" disabled={busy || disabled} onClick={reread}>Relire le statut</Button>}
        {changed && <div className="space-y-2">
          <p role="alert">Vérifiez le statut actuel avant de revoir votre choix.</p>
          <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => setChanged(false)}>Revoir mon choix</Button>{" "}
          <Button type="button" variant="ghost" disabled={busy || disabled} onClick={() => { setChanged(false); setSelection(null); }}>Garder le statut actuel</Button>
        </div>}
      </>}
  </section>;
}
