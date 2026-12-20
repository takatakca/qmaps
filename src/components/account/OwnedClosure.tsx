import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";
import { isModerationAccessRefusal, useModerationQueue } from "@/hooks/useModerationQueue";
import {
  DELETE_CONFIRMATION_TOKEN,
  STATUS_LABELS_FR,
  isDeletionConfirmationValid,
  type AccountDeletionStatus,
} from "@/lib/accountDeletion";

type Closure = {
  id: string;
  status: AccountDeletionStatus;
  requested_at: string;
};

export function OwnedClosure({ userId }: { userId: string }) {
  return <ScopedOwnedClosure key={userId} userId={userId} />;
}

function ScopedOwnedClosure({ userId }: { userId: string }) {
  const route = "me/closure?" + new URLSearchParams({ account: userId });
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [sessionChanged, setSessionChanged] = useState(false);
  const [error, setError] = useState("");
  const changing = useRef<AbortController | null>(null);
  useEffect(() => () => changing.current?.abort(), []);
  const query = useQuery({
    queryKey: ["qmaps-closure", userId],
    queryFn: ({ signal }) => ownedApiWithDeadline<{ request: Closure | null }>(route, signal),
    networkMode: "always",
    retry: false,
  });
  const locked = busy || sessionChanged || query.fetchStatus !== "idle";
  async function change(method: "POST" | "DELETE") {
    if (changing.current || locked || !query.isSuccess) return;
    const request = new AbortController();
    changing.current = request;
    setBusy(true);
    setError("");
    try {
      await ownedApiWithDeadline(
        route,
        request.signal,
        method,
        method === "POST" ? { confirmation: confirmation.trim() } : undefined,
        200,
      );
      if (request.signal.aborted) return;
      setConfirmation("");
      await query.refetch({ throwOnError: false });
    } catch (e) {
      if (request.signal.aborted) return;
      if (e instanceof QmapsRequestError && e.status !== 408 && e.status < 500) {
        setError(e.message);
        if (changedClosureSession(e)) setSessionChanged(true);
        return;
      }
      // The write may have committed before the response was interrupted.
      await query.refetch({ throwOnError: false });
    } finally {
      if (changing.current === request) {
        changing.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (isDeletionConfirmationValid(confirmation)) void change("POST");
  };
  if (query.isPending) return <p>Chargement de la demande…</p>;
  if (query.isError)
    return (
      <p role="alert">
        {query.error.message}{" "}
        {!sessionChanged && !changedClosureSession(query.error) &&
          <Button disabled={locked} onClick={() => void query.refetch()}>Réessayer</Button>}
      </p>
    );
  const item = query.data.request;
  return (
    <section className="space-y-4">
      {item && (
        <p role="status">
          Demande du {new Date(item.requested_at).toLocaleDateString("fr-CA")} ·{" "}
          {STATUS_LABELS_FR[item.status]}
        </p>
      )}
      {item?.status === "pending" ? (
        <Button
          variant="outline"
          disabled={locked}
          onClick={() => void change("DELETE")}
        >
          Annuler ma demande
        </Button>
      ) : item?.status === "processing" ? (
        <p>Votre demande est en traitement.</p>
      ) : (
        <form className="space-y-3" onSubmit={submit}>
          <Label htmlFor="confirm-closure">
            Saisissez {DELETE_CONFIRMATION_TOKEN} pour demander la suppression
            du compte.
          </Label>
          <Input
            autoComplete="off"
            id="confirm-closure"
            disabled={locked}
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
          <Button
            variant="destructive"
            disabled={locked || !isDeletionConfirmationValid(confirmation)}
          >
            Demander la suppression de mon compte
          </Button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function ClosureReview({ id, busy, onFinish }: { id: string; busy: boolean; onFinish: (confirmation: string) => void }) {
  const [confirmation, setConfirmation] = useState("");
  const canFinish = !busy && confirmation === id;
  return (
    <details onToggle={(event) => { if (!event.currentTarget.open) setConfirmation(""); }}>
      <summary>Terminer la fermeture</summary>
      <p>
        Après vérification des données à conserver et des droits du
        commerce, saisissez le numéro de demande {id} pour
        supprimer définitivement les accès et les données privées.
      </p>
      <Input
        aria-label="Numéro de demande vérifié"
        autoComplete="off"
        disabled={busy}
        value={confirmation}
        onChange={(e) => setConfirmation(e.target.value)}
      />
      <Button
        variant="destructive"
        disabled={!canFinish}
        onClick={() => {
          if (!canFinish) return;
          setConfirmation("");
          onFinish(confirmation);
        }}
      >
        Fermer définitivement le compte
      </Button>
    </details>
  );
}

type ClosureQueueProps = {
  userId: string;
  onVerifySession: (signal: AbortSignal) => Promise<boolean>;
};

export function ClosureQueue(props: ClosureQueueProps) {
  return <ScopedClosureQueue key={props.userId} {...props} />;
}

const changedClosureSession = (error: unknown) => error instanceof QmapsRequestError &&
  error.status === 409 && error.message === "Session modifiée";

function ScopedClosureQueue({ userId, onVerifySession }: ClosureQueueProps) {
  const account = "?" + new URLSearchParams({ account: userId });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ userId: string; id: string; operation: "start" | "finish" } | null>(null);
  const processing = useRef<AbortController | null>(null);
  useEffect(() => () => processing.current?.abort(), []);
  const readFailureMessage = "Impossible de vérifier la file des demandes de fermeture.";
  const access = useModerationQueue({
    userId, name: "closures", onVerifySession, readFailureMessage,
    onRefused: () => setError(""),
    read: async signal => {
      const rows = await ownedApiWithDeadline<(Closure & { user_id: string })[]>("console/closures" + account, signal);
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" || !row.id ||
          typeof row.user_id !== "string" || !row.user_id || typeof row.requested_at !== "string" ||
          (row.status !== "pending" && row.status !== "processing"))) throw new Error(readFailureMessage);
      return rows;
    },
  });
  const list = access.query;
  const locked = busy || !!access.refusal || list.fetchStatus !== "idle";
  async function process(id: string, operation: "start" | "finish", confirmation?: string) {
    if (processing.current || locked || !list.isSuccess || !list.data.some(row => row.id === id &&
        row.status === (operation === "start" ? "pending" : "processing")) ||
        (operation === "finish" && confirmation !== id)) return;
    const request = new AbortController();
    const { signal } = request;
    processing.current = request;
    setBusy(true);
    setError("");
    setReceipt(null);
    let refresh = true;
    try {
      const response = await ownedApiWithDeadline<unknown>(
        `console/closures/${encodeURIComponent(id)}/${operation}${account}`,
        signal,
        "POST",
        operation === "finish" ? { confirmation } : undefined,
      );
      if (signal.aborted) return;
      // The closure API confirms a completed action with HTTP 204, distinct from the queue read.
      if (response !== undefined) throw new Error("Le serveur n’a pas confirmé la demande.");
      setReceipt({ userId, id, operation });
    } catch (e) {
      if (signal.aborted) return;
      if (isModerationAccessRefusal(e)) {
        access.refuse(e);
        refresh = false;
      } else setError(e instanceof Error ? e.message : "Mise à jour impossible");
    } finally {
      if (refresh && !signal.aborted) await list.refetch();
      processing.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="space-y-2">
      <h3 className="text-xl font-semibold">Demandes de fermeture</h3>
      {!access.refusal && receipt?.userId === userId && <p role="status">
        {receipt.operation === "finish" ? "Fermeture confirmée" : "Prise en charge confirmée"} pour la demande {receipt.id}.
      </p>}
      {access.refusal ? <div className="space-y-2">
        <p role="alert">{access.recoveryError || access.refusal.message}</p>
        <Button type="button" variant="outline" disabled={busy || access.verifying}
          aria-label="Vérifier ma connexion pour les demandes de fermeture"
          onClick={() => void access.verifyAccess()}>Vérifier ma connexion</Button>
      </div> : list.isPending ? (
        <p>Chargement…</p>
      ) : list.isError ? (
        <div className="space-y-2">
          <p role="alert">{list.error.message}</p>
          <Button type="button" variant="outline" disabled={locked} onClick={() => void list.refetch()}>
            Réessayer de charger les demandes
          </Button>
        </div>
      ) : list.data.length === 0 ? (
        <p>Aucune demande en attente de traitement.</p>
      ) : (
        <ul>
          {list.data.map((r) => (
            <li key={r.id} className="space-y-1 rounded border p-3">
              <p>Compte {r.user_id}</p>
              <p>
                {new Date(r.requested_at).toLocaleDateString("fr-CA")} ·{" "}
                {STATUS_LABELS_FR[r.status]}
              </p>
              {r.status === "pending" && (
                <Button
                  disabled={locked}
                  onClick={() => void process(r.id, "start")}
                >
                  Prendre en charge
                </Button>
              )}
              {r.status === "processing" && (
                <ClosureReview key={`${userId}:${r.id}`} id={r.id} busy={locked}
                  onFinish={(confirmation) => void process(r.id, "finish", confirmation)} />
              )}
            </li>
          ))}
        </ul>
      )}
      {!access.refusal && error && <p role="alert">{error}</p>}
    </section>
  );
}
