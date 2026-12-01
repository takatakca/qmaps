import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ownedApi } from "@/lib/ownedApi";
import { ownedAdminQueryKey } from "@/lib/ownedAdminQueries";

type Report = { id: string; name: string; reports: number };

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
  const reports = useQuery({
    queryKey: [...ownedAdminQueryKey(userId), "photo-reports"],
    queryFn: () => ownedApi<Report[]>("console/photo-reports"),
    retry: false,
  });
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function resolve(id: string, decision: "dismiss" | "remove") {
    setBusy(true);
    try {
      await ownedApi("console/photo-reports/" + id + "/" + decision, "POST");
      await reports.refetch();
      setNote(decision === "remove" ? "Photo retirée" : "Signalement classé");
      setConfirm(null);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Action impossible");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2">
      <h3 className="text-xl font-semibold">Photos signalées</h3>
      {reports.isPending ? (
        <p>Chargement…</p>
      ) : reports.isError ? (
        <p role="alert">{reports.error.message}</p>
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
              disabled={busy}
              variant="outline"
              onClick={() => void resolve(row.id, "dismiss")}
            >
              Conserver la photo
            </Button>
            {confirm === row.id ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => void resolve(row.id, "remove")}
                >
                  Confirmer le retrait
                </Button>
                <Button variant="outline" onClick={() => setConfirm(null)}>
                  Annuler
                </Button>
              </>
            ) : (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => setConfirm(row.id)}
              >
                Retirer la photo
              </Button>
            )}
          </article>
        ))
      )}
      <p role="status">{note}</p>
    </section>
  );
}
