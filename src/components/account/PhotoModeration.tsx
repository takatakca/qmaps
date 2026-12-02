import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import { ownedAdminQueryKey } from "@/lib/ownedAdminQueries";

type Report = { id: string; name: string; reports: number };
const reportRoute = "console/photo-reports";
const reportId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const permissionRefusal = (error: unknown) => error instanceof QmapsRequestError &&
  (error.status === 401 || error.status === 403 || (error.status === 409 && error.message === "Session modifiée"));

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

export default function PhotoModeration({ userId }: { userId: string }) {
  const account = "?" + new URLSearchParams({ account: userId });
  const reports = useQuery({
    queryKey: [...ownedAdminQueryKey(userId), "photo-reports"],
    queryFn: async ({ signal }) => {
      const rows = await ownedApi<Report[]>(reportRoute + account, "GET", undefined, signal);
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" ||
          row.id.length !== 36 || !reportId.test(row.id) ||
          typeof row.name !== "string" || !Number.isSafeInteger(row.reports) || row.reports < 1)) {
        throw new Error("La file des photos signalées n’a pas pu être vérifiée.");
      }
      return rows;
    },
    networkMode: "always",
    retry: false,
  });
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [blockedAfterRefusal, setBlockedAfterRefusal] = useState(false);
  const [note, setNote] = useState<{ kind: "alert" | "status"; text: string } | null>(null);
  const submitting = useRef(false);
  const locked = busy || reports.fetchStatus !== "idle" || blockedAfterRefusal;
  async function resolve(id: string, decision: "dismiss" | "remove") {
    if (submitting.current || locked || !reports.isSuccess || !reports.data.some(row => row.id === id) ||
        (decision === "remove" && confirm !== id)) return;
    submitting.current = true;
    setBusy(true);
    setNote(null);
    try {
      const receipt = await ownedApi<unknown>(`${reportRoute}/${encodeURIComponent(id)}/${decision}${account}`, "POST");
      // ownedApi returns undefined only for HTTP 204; arbitrary JSON is not a receipt.
      if (receipt !== undefined) throw new Error("Reçu de décision inattendu");
      setNote({ kind: "status", text: decision === "remove" ? "Photo retirée" : "Signalement classé" });
      setConfirm(null);
      await reports.refetch();
    } catch (e) {
      setConfirm(null);
      if (permissionRefusal(e)) {
        setBlockedAfterRefusal(true);
        setNote({ kind: "alert", text: e instanceof Error ? e.message : "Accès propriétaire requis" });
      } else if (!(e instanceof QmapsRequestError) || [404, 408, 409].includes(e.status) || e.status >= 500) {
        // The original action may have been committed or taken by another admin.
        // Read the queue again without treating absence as a decision receipt.
        setNote({ kind: "alert", text: "La décision n’a pas été confirmée. Vérifiez la file avant de réessayer." });
        await reports.refetch();
      } else {
        setNote({ kind: "alert", text: e.message });
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2">
      <h3 className="text-xl font-semibold">Photos signalées</h3>
      {reports.isPending ? (
        <p>Chargement…</p>
      ) : reports.isError ? (
        <div className="space-y-2">
          <p role="alert">{reports.error.message}</p>
          {!permissionRefusal(reports.error) && <Button variant="outline" disabled={locked}
            onClick={() => void reports.refetch()}>Réessayer de charger les photos signalées</Button>}
        </div>
      ) : !reports.data.length ? (
        <p>Aucun signalement en attente.</p>
      ) : (
        reports.data.map((row) => (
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
      {note && <p role={note.kind}>{note.text}</p>}
    </section>
  );
}
