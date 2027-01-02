import { useEffect, useRef, useState } from "react";
import { useTransferReceipts } from "@/hooks/useTransferReceipts";
import { focusManager, onlineManager } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { isModerationAccessRefusal } from "@/hooks/useModerationQueue";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";

type DecisionStatus = "approved" | "rejected";
type HistoryRow = { id: string; placeId: string | null; placeName: string | null; status: DecisionStatus; reviewedAt: string };
type Outcome = { attributionConfirmed: boolean; rejectionCode?: string; rejectionLabel?: string };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const listFailure = "Impossible de vérifier les décisions récentes.";
const receiptFailure = "Impossible de vérifier le reçu de cette décision.";
const isId = (value: unknown): value is string => typeof value === "string" && value.length === 36 && uuid.test(value);
const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : null;

function verifyHistory(payload: unknown, userId: string): HistoryRow[] {
  const value = record(payload);
  if (!value || value.account !== userId || !Array.isArray(value.items) || value.items.length > 25) throw new Error(listFailure);
  const seen = new Set<string>();
  return value.items.map(item => {
    const row = record(item);
    if (!row || !isId(row.id) || seen.has(row.id) || (row.status !== "approved" && row.status !== "rejected") ||
        typeof row.reviewedAt !== "string" || !iso.test(row.reviewedAt) || !Number.isFinite(Date.parse(row.reviewedAt))) {
      throw new Error(listFailure);
    }
    const named = isId(row.placeId) && typeof row.placeName === "string" && row.placeName.trim().length > 0;
    if (!named && (row.placeId !== null || row.placeName !== null)) throw new Error(listFailure);
    seen.add(row.id);
    // Copy the known fields. The list is never a source of claimant contact or decision notes.
    return { id: row.id, status: row.status, reviewedAt: row.reviewedAt,
      placeId: named ? row.placeId as string : null, placeName: named ? row.placeName as string : null };
  });
}
const titles = { approved: "Demande approuvée", rejected: "Demande refusée" } as const;
const date = new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" });

export default function OwnedClaimDecisionHistory({ userId, disabled, onRefused, verifyReceipt, onVerified, onReading }: {
  userId: string;
  disabled: boolean;
  onRefused: (failure: QmapsRequestError) => void;
  onVerified: (id: string, status: DecisionStatus, rejectionCode?: string) => void;
  onReading: (id: string | null) => void;
  verifyReceipt: (value: unknown, id: string, status: DecisionStatus) => Outcome | null;
}) {
  const scope = "?" + new URLSearchParams({ account: userId });
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [listError, setListError] = useState("");
  const [receiptError, setReceiptError] = useState("");
  const [receipt, setReceipt] = useState<{ id: string; outcome: Outcome; revision: number } | null>(null);
  const [busy, setBusy] = useState<"list" | { id: string } | null>(null);
  // Only lock the corresponding queue action while its receipt is in flight.
  useEffect(() => {
    if (!busy || busy === "list") return;
    onReading(busy.id);
    return () => onReading(null);
  }, [busy, onReading]);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  // A transfer in another tab does not update our per-listing revisions.
  // Both counters only increase, including while a receipt read is in flight.
  const [resumeRevision, setResumeRevision] = useState(0);
  useEffect(() => {
    if (!open) return;
    const invalidate = (resumed: boolean) => {
      if (resumed) setResumeRevision(value => value + 1);
    };
    const unsubscribeFocus = focusManager.subscribe(invalidate);
    const unsubscribeOnline = onlineManager.subscribe(invalidate);
    return () => { unsubscribeFocus(); unsubscribeOnline(); };
  }, [open]);

  function close() {
    active.current?.abort();
    active.current = null;
    setBusy(null);
    setRows(null);
    setListError("");
    setReceipt(null);
    setReceiptError("");
    setOpen(false);
  }

  async function read(kind: "list" | { id: string }, path: string, accept: (value: unknown) => void) {
    if (disabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(kind);
    try {
      const value = await ownedApiWithDeadline<unknown>(path + scope, controller.signal);
      if (active.current !== controller || controller.signal.aborted) return;
      accept(value);
    } catch (error) {
      if (active.current !== controller || controller.signal.aborted) return;
      if (isModerationAccessRefusal(error)) onRefused(error);
      else if (kind !== "list") setReceiptError(receiptFailure);
      else setListError(error instanceof QmapsRequestError && error.status === 404
        ? "L’historique des décisions n’est pas disponible sur ce serveur." : listFailure);
    } finally {
      if (active.current === controller) { active.current = null; setBusy(null); }
    }
  }

  function load() {
    if (disabled || active.current) return;
    setOpen(true);
    setRows(null);
    setListError("");
    setReceipt(null);
    setReceiptError("");
    void read("list", "console/claim-decisions", value => setRows(verifyHistory(value, userId)));
  }

  const transfers = useTransferReceipts();
  const pendingPlace = transfers?.decision[0]?.transfer.placeId.toLowerCase();
  const pending = (row: HistoryRow) => row.status === "approved" && !!pendingPlace &&
    (row.placeId === null || row.placeId === pendingPlace);
  const revisionFor = (row: HistoryRow) => resumeRevision + (transfers?.revisions.get(row.placeId) ?? 0);

  function attribution(row: HistoryRow, readRevision: number, confirmed: boolean) {
    if (pending(row)) return "Vérifiez d’abord le reçu du transfert.";
    if (readRevision !== revisionFor(row)) return "La gestion a pu changer. Relisez le reçu pour vérifier l’attribution.";
    return confirmed ? "L’attribution actuelle est confirmée par ce reçu." : "L’attribution actuelle n’est pas confirmée par ce reçu.";
  }

  function readReceipt(row: HistoryRow) {
    if (disabled || active.current || pending(row)) return;
    // A read started before a transfer may arrive after it completes.
    const revision = revisionFor(row);
    setReceipt(null);
    setReceiptError("");
    void read({ id: row.id }, `console/claims/${encodeURIComponent(row.id)}`, value => {
      const outcome = verifyReceipt(value, row.id, row.status);
      if (!outcome) throw new Error(receiptFailure);
      onVerified(row.id, row.status, outcome.rejectionCode);
      setReceipt({ id: row.id, outcome, revision });
    });
  }

  if (!open) return <Button type="button" variant="outline" disabled={disabled} onClick={load}>Décisions récentes</Button>;
  return <section className="space-y-3 rounded border p-3" aria-label="Mes décisions récentes">
    <h3 className="font-semibold">Mes décisions récentes</h3>
    <p className="text-sm">Les 25 dernières décisions de ce compte. Les noms des fiches datent du dernier chargement de la liste.</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={disabled || !!busy} onClick={load}>Actualiser les décisions</Button>
      <Button type="button" variant="ghost" onClick={close}>Fermer les décisions récentes</Button>
    </div>
    {busy === "list" && <p role="status">Vérification des décisions récentes…</p>}
    {listError && <p role="alert">{listError}</p>}
    {rows?.length === 0 && <p>Aucune décision récente de ce compte.</p>}
    {!!rows?.length && <ul className="space-y-2">{rows.map(row => <li key={row.id} className="space-y-1 rounded border p-2">
      <p className="font-medium">{row.placeName ?? "Fiche non disponible"}</p>
      <p>{titles[row.status]} · <time dateTime={row.reviewedAt}>{date.format(new Date(row.reviewedAt))}</time></p>
      <Button type="button" variant="outline" disabled={disabled || !!busy || pending(row)} onClick={() => readReceipt(row)}>Relire le reçu</Button>
      {/* The exact receipt confirms the outcome, not the current name of the listing. */}
      {receipt?.id === row.id && <section aria-label="Reçu de décision" className="rounded border p-2" aria-live="polite">
        <p>{titles[row.status]}</p>
        {row.status === "approved" && <p>{attribution(row, receipt.revision, receipt.outcome.attributionConfirmed)}</p>}
        {receipt.outcome.rejectionLabel && <p>Motif visible par le demandeur · {receipt.outcome.rejectionLabel}</p>}
      </section>}
    </li>)}</ul>}
    {busy && busy !== "list" && <p role="status">Vérification du reçu exact…</p>}
    {receiptError && <p role="alert">{receiptError}</p>}
  </section>;
}
