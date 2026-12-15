import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";
import { isModerationAccessRefusal, useModerationQueue } from "@/hooks/useModerationQueue";

type Report = { id: string; name: string; reports: number };
const reportRoute = "console/photo-reports";
const reportId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const cursorFormat = /^[A-Za-z0-9_-]{1,160}$/;

function ReportedPhoto({ report, userId }: { report: Report; userId: string }) {
  const [preview, setPreview] = useState<"public" | "private" | "missing">("public");
  const id = encodeURIComponent(report.id);
  if (preview === "missing") return <div className="space-y-2">
    <p role="status">Impossible d’afficher la photo signalée.</p>
    <Button type="button" variant="outline" size="sm" onClick={() => setPreview("public")}>
      Réessayer d’afficher la photo
    </Button>
  </div>;
  const src = preview === "public"
    ? "/api/v1/photos/" + id
    : `/api/v1/browser/console/photo-reports/${id}/preview?${new URLSearchParams({ account: userId })}`;
  return <img
    key={preview}
    className="max-h-40 rounded"
    src={src}
    alt={"Photo signalée de " + report.name}
    onError={() => setPreview(preview === "public" ? "private" : "missing")}
  />;
}

export default function PhotoModeration({ userId, onVerifySession, pagingAvailable = false }: {
  userId: string; onVerifySession?: (signal: AbortSignal) => Promise<boolean>; pagingAvailable?: boolean;
}) {
  const account = "?" + new URLSearchParams({ account: userId });
  const [history, setHistory] = useState<(string | null)[]>([null]);
  const cursor = pagingAvailable ? history[history.length - 1] : undefined;
  const params = new URLSearchParams(account);
  if (cursor) params.set("after", cursor);
  const listRoute = pagingAvailable ? reportRoute + "/page?" + params : reportRoute + account;
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "alert" | "status"; text: string } | null>(null);
  const submitting = useRef<AbortController | null>(null);
  useEffect(() => () => submitting.current?.abort(), []);
  const access = useModerationQueue({
    userId, name: "photo-reports", cursor, onVerifySession,
    onRefused: () => setConfirm(null), onRecovered: () => setNote(previous => previous?.kind === "status" ? previous : null),
    read: async signal => {
      const value = await ownedApiWithDeadline<unknown>(listRoute, signal);
      const page = pagingAvailable && value && typeof value === "object" &&
        "items" in value && "nextCursor" in value ? value : null;
      const rows = page ? page.items : value;
      const nextCursor = page ? page.nextCursor : null;
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" ||
          row.id.length !== 36 || !reportId.test(row.id) ||
          typeof row.name !== "string" || !Number.isSafeInteger(row.reports) || row.reports < 1) ||
          (pagingAvailable && (!page || rows.length > 50)) ||
          (nextCursor !== null && (!rows.length || typeof nextCursor !== "string" || !cursorFormat.test(nextCursor)))) {
        throw new Error("La file des photos signalées n’a pas pu être vérifiée.");
      }
      return { items: rows as Report[], nextCursor: typeof nextCursor === "string" ? nextCursor : null };
    },
  });
  const reports = access.query;
  const locked = busy || reports.fetchStatus !== "idle" || !!access.refusal;
  const previous = pagingAvailable && history.length > 1;
  const nextCursor = reports.isSuccess ? reports.data.nextCursor : null;
  const next = nextCursor !== null && !history.includes(nextCursor) ? nextCursor : null;

  function changePage(direction: "previous" | "next") {
    if (locked || submitting.current) return;
    if (direction === "previous" && previous) setHistory(current => current === history ? current.slice(0, -1) : current);
    else if (direction === "next" && next !== null) setHistory(current => current === history ? [...current, next] : current);
    else return;
    setConfirm(null);
    setNote(null);
  }

  async function resolve(id: string, decision: "dismiss" | "remove") {
    if (submitting.current || locked || !reports.isSuccess || !reports.data.items.some(row => row.id === id) ||
        (decision === "remove" && confirm !== id)) return;
    const request = new AbortController();
    const { signal } = request;
    submitting.current = request;
    setBusy(true);
    setNote(null);
    try {
      const receipt = await ownedApiWithDeadline<unknown>(`${reportRoute}/${encodeURIComponent(id)}/${decision}${account}`, signal, "POST");
      if (signal.aborted) return;
      // ownedApi returns undefined only for HTTP 204; arbitrary JSON is not a receipt.
      if (receipt !== undefined) throw new Error("Reçu de décision inattendu");
      setNote({ kind: "status", text: decision === "remove" ? "Photo retirée" : "Signalement classé" });
      setConfirm(null);
      await reports.refetch();
    } catch (e) {
      if (signal.aborted) return;
      setConfirm(null);
      if (isModerationAccessRefusal(e)) {
        access.refuse(e);
      } else if (!(e instanceof QmapsRequestError) || [404, 408, 409].includes(e.status) || e.status >= 500) {
        // The original action may have been committed or taken by another admin.
        // Read the queue again without treating absence as a decision receipt.
        setNote({ kind: "alert", text: "La décision n’a pas été confirmée. Vérifiez la file avant de réessayer." });
        await reports.refetch();
      } else {
        setNote({ kind: "alert", text: e.message });
      }
    } finally {
      submitting.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="space-y-2">
      <h3 className="text-xl font-semibold">Photos signalées</h3>
      {access.refusal ? <div className="space-y-2">
        <p role="alert">{access.recoveryError || access.refusal.message}</p>
        {onVerifySession && <Button type="button" variant="outline" disabled={busy || access.verifying}
          aria-label="Vérifier ma connexion pour les photos signalées"
          onClick={() => void access.verifyAccess()}>Vérifier ma connexion</Button>}
      </div> : reports.isPending ? (
        <p>Chargement…</p>
      ) : reports.isError ? (
        <div className="space-y-2">
          <p role="alert">{reports.error.message}</p>
          <Button variant="outline" disabled={locked}
            onClick={() => void reports.refetch()}>Réessayer de charger les photos signalées</Button>
        </div>
      ) : !reports.data.items.length ? (
        <p>{previous ? "Aucun signalement en attente sur cette page." : "Aucun signalement en attente."}</p>
      ) : (
        reports.data.items.map((row) => (
          <article key={row.id} className="space-y-2 rounded border p-3">
            <ReportedPhoto key={userId + ":" + row.id} report={row} userId={userId} />
            <p>
              {row.name} · Signalements reçus ({row.reports})
            </p>
            <Button
              disabled={locked}
              variant="outline"
              onClick={() => void resolve(row.id, "dismiss")}
            >
              Conserver la photo
            </Button>
            {confirm === row.id ? (
              <>
                <Button
                  disabled={locked}
                  onClick={() => void resolve(row.id, "remove")}
                >
                  Confirmer le retrait
                </Button>
                <Button variant="outline" disabled={locked} onClick={() => setConfirm(null)}>
                  Annuler
                </Button>
              </>
            ) : (
              <Button
                disabled={locked}
                variant="outline"
                onClick={() => setConfirm(row.id)}
              >
                Retirer la photo
              </Button>
            )}
          </article>
        ))
      )}
      {!access.refusal && (previous || next !== null) && <nav className="flex flex-wrap gap-2" aria-label="Pages des photos signalées">
        <Button type="button" variant="outline" disabled={locked || !previous} onClick={() => changePage("previous")}>
          Page précédente
        </Button>
        <Button type="button" variant="outline" disabled={locked || next === null} onClick={() => changePage("next")}>
          Page suivante
        </Button>
      </nav>}
      {!access.refusal && note && <p role={note.kind}>{note.text}</p>}
    </section>
  );
}
