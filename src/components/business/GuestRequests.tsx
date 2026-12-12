import { useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  guestServices,
  guestDescription,
  statusLabel,
  changeGuestStatus,
  type GuestRequest,
} from "@/lib/guestRequests";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type GuestDraft = Pick<GuestRequest, "business_id" | "kind" | "guest_name" | "party_size" | "requested_time">;
type Submission = { draft: GuestDraft; account: string };
type GuestAction = { type: "create"; submission: Submission } | { type: "cancel"; row: GuestRequest };
const receiptFields = "id,business_id,user_id,kind,guest_name,party_size,requested_time,status";
const unconfirmedMessage = "La demande n’a pas été confirmée. Votre saisie est conservée.";
const openStatuses = ["pending", "accepted"] as const;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function sameLocalTime(value: string | null, requested: string | null) {
  if (requested === null) return value === null;
  if (typeof value !== "string") return false;
  const local = value.replace(" ", "T");
  // A datetime-local field sends minutes, and PostgreSQL may return seconds.
  return local === requested || (requested.length === 16 &&
    local.startsWith(requested) && /^:00(?:\.0+)?$/.test(local.slice(16)));
}

function sameRequestScope(row: Pick<GuestRequest, "id" | "business_id" | "user_id" | "kind"> | null, attempt: Submission) {
  return !!row && typeof row.id === "string" && row.id.length === 36 && uuid.test(row.id) && row.business_id === attempt.draft.business_id &&
    row.user_id === attempt.account && row.kind === attempt.draft.kind;
}

function sameRequestValues(row: GuestDraft, draft: GuestDraft) {
  return row.guest_name === draft.guest_name && row.party_size === draft.party_size && sameLocalTime(row.requested_time, draft.requested_time);
}

export default function GuestRequests({ businessId }: { businessId: string }) {
  const { user } = useAuth();
  return (
    <Requests
      key={JSON.stringify([user?.id, businessId])}
      businessId={businessId}
      userId={user?.id}
    />
  );
}

function Requests({
  businessId,
  userId,
}: {
  businessId: string;
  userId?: string;
}) {
  const cache = useQueryClient();
  const [kind, setKind] = useState<GuestRequest["kind"] | null>(null);
  const [name, setName] = useState("");
  const [size, setSize] = useState("2");
  const [date, setDate] = useState("");
  const [unconfirmed, setUnconfirmed] = useState<Submission | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const running = useRef(false);
  const scope = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => { controller.abort(); };
  }, []);
  const settings = useQuery({
    queryKey: ["guest-services", businessId, userId ?? "visitor"],
    queryFn: () => guestServices(businessId),
  });
  const key = ["my-guest-requests", businessId, userId];
  const mine = useQuery({
    queryKey: key,
    enabled: !!userId,
    refetchInterval: 30000,
    queryFn: async () => {
      const rows = () =>
        supabase
          .from("guest_requests")
          .select("*")
          .eq("business_id", businessId)
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false });
      const [active, recent] = await Promise.all([
        rows().in("status", ["pending", "accepted"]),
        rows().in("status", ["completed", "cancelled", "declined"]).limit(10),
      ]);
      if (active.error || recent.error) throw active.error || recent.error;
      return [...active.data, ...recent.data];
    },
  });
  const update = useMutation({
    retry: false,
    mutationFn: async (action: GuestAction & { signal: AbortSignal }) => {
      if (action.type === "cancel") {
        await changeGuestStatus(action.row, "cancelled");
        return true;
      }
      const { submission, signal } = action;
      const write = supabase.from("guest_requests")
        .insert(submission.draft)
        .select(receiptFields)
        .abortSignal(signal).maybeSingle();
      const receipt = await Promise.resolve(write).catch(() => null);
      if (!receipt) return false;
      const { data, error, status } = receipt;
      if (error && [400, 401, 403, 422].includes(status)) throw error;
      return !error && (status === 200 || status === 201) && sameRequestScope(data, submission) &&
        data?.status === "pending" && sameRequestValues(data, submission.draft);
    },
    onSuccess: (confirmed, action) => {
      if (action.signal.aborted || action.type === "cancel") return;
      if (!confirmed) {
        setUnconfirmed(action.submission);
        setRecoveryMessage(unconfirmedMessage);
        return;
      }
      setKind(null);
      setDate("");
    },
    onSettled: async (confirmed, _error, action) => {
      try {
        if (action.signal.aborted || confirmed === false) return;
        await Promise.all([
          cache.invalidateQueries({ queryKey: key }),
          cache.invalidateQueries({ queryKey: ["guest-queue", businessId] }),
        ]);
      } finally {
        running.current = false;
      }
    },
  });

  function run(action: GuestAction) {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || running.current) return;
    running.current = true;
    update.mutate({ ...action, signal });
  }

  async function verifySubmission() {
    const signal = scope.current?.signal;
    if (!unconfirmed || !signal || signal.aborted || running.current) return;
    const { draft, account } = unconfirmed;
    running.current = true;
    setVerifying(true);
    try {
      const { data, error, status } = await supabase.from("guest_requests")
        .select(receiptFields).eq("business_id", draft.business_id).eq("user_id", account)
        .eq("kind", draft.kind).in("status", openStatuses).limit(2).abortSignal(signal);
      if (signal.aborted) return;
      if (error || status !== 200 || !Array.isArray(data) || data.length > 1) throw new Error(unconfirmedMessage);
      const row = data[0];
      if (row && (!sameRequestScope(row, unconfirmed) || (row.status !== "pending" && row.status !== "accepted"))) {
        throw new Error(unconfirmedMessage);
      }
      if (row && !sameRequestValues(row, draft)) {
        setRecoveryMessage("Une autre demande est déjà active pour ce service. Votre saisie est conservée.");
        await cache.invalidateQueries({ queryKey: key, exact: true });
        return;
      }
      // This read confirms what exists, which may include a prior identical request.
      setUnconfirmed(null);
      if (row) {
        setRecoveryMessage("Une demande correspondante est déjà enregistrée.");
        setKind(null);
        setDate("");
      } else {
        setRecoveryMessage("Aucune demande active n’a été retrouvée. Votre saisie est conservée.");
      }
      await cache.invalidateQueries({ queryKey: key, exact: true });
    } catch {
      if (!signal.aborted) setRecoveryMessage(unconfirmedMessage);
    } finally {
      running.current = false;
      if (!signal.aborted) setVerifying(false);
    }
  }

  const available = settings.data;
  const options = (["reservation", "waitlist"] as const).filter(
    (k) => available?.[k === "reservation" ? "reservations" : "waitlist"],
  );
  const frozen = update.isPending || verifying || !!unconfirmed;
  const activeRequest = (kind: GuestRequest["kind"]) => mine.data?.some(row =>
    row.kind === kind && (row.status === "accepted" || row.status === "pending"));
  const canSend = kind !== null && options.includes(kind) && settings.isSuccess && mine.isSuccess && !activeRequest(kind) &&
    !frozen && !!name.trim();
  if (
    !options.length &&
    !mine.data?.length &&
    !settings.isError &&
    !mine.isError &&
    !recoveryMessage
  )
    return null;
  return (
    <section className="mx-4 my-4 rounded-xl border p-4 space-y-3">
      <h2 className="font-heading text-lg font-semibold">
        Réservations et liste d’attente
      </h2>
      {settings.isError && (
        <Button variant="outline" onClick={() => settings.refetch()}>
          Recharger les disponibilités
        </Button>
      )}
      {mine.isError && (
        <Button variant="outline" onClick={() => mine.refetch()}>
          Recharger mes demandes
        </Button>
      )}
      {options.length > 0 &&
        (!userId ? (
          <Link className="text-primary underline" to="/auth">
            Me connecter pour faire une demande
          </Link>
        ) : (
          <div className="flex flex-wrap gap-2">
            {options.map((k) => (
              <Button
                key={k}
                variant="outline"
                disabled={
                  mine.isPending ||
                  mine.isError ||
                  frozen || activeRequest(k)
                }
                onClick={() => {
                  setKind(k);
                  setRecoveryMessage("");
                  update.reset();
                }}
              >
                {k === "reservation"
                  ? "Demander une réservation"
                  : "Joindre la liste d’attente"}
              </Button>
            ))}
          </div>
        ))}
      {userId && kind && (options.includes(kind) || unconfirmed) && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSend) return;
            setRecoveryMessage("");
            run({ type: "create", submission: { account: userId, draft: {
              business_id: businessId, kind, guest_name: name.trim(), party_size: Number(size),
              requested_time: kind === "reservation" ? date : null,
            } } });
          }}
        >
          <label className="block">
            Nom pour l’accueil
            <Input
              required
              maxLength={80}
              disabled={frozen}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="block">
            Nombre de personnes
            <Input
              required
              type="number"
              min={1}
              max={30}
              disabled={frozen}
              value={size}
              onChange={(e) => setSize(e.target.value)}
            />
          </label>
          {kind === "reservation" && (
            <label className="block">
              Date et heure souhaitées (heure de Montréal)
              <Input
                required
                type="datetime-local"
                disabled={frozen}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          )}
          <p className="text-sm text-muted-foreground">
            Le commerce confirmera votre demande ici.
          </p>
          <Button disabled={!canSend}>
            Envoyer la demande
          </Button>
        </form>
      )}
      {recoveryMessage && <p role={unconfirmed ? "alert" : "status"}>{recoveryMessage}</p>}
      {unconfirmed && <Button type="button" variant="outline" onClick={() => void verifySubmission()}
        disabled={verifying || update.isPending}>Relire ma demande</Button>}
      {update.isError && (
        <p role="alert">
          {update.variables?.type === "cancel"
            ? "L’annulation n’a pas été confirmée. Vérifiez l’état de cette demande."
            : "Enregistrement impossible. Vérifiez la date et vos demandes, puis réessayez."}
        </p>
      )}
      {mine.data?.map((row) => (
        <div className="border-t pt-2" key={row.id}>
          <p>
            {guestDescription(row)} · <strong>{statusLabel[row.status]}</strong>
          </p>
          {["accepted", "pending"].includes(row.status) && (
            <Button
              variant="link"
              disabled={update.isPending || verifying}
              onClick={() => run({ type: "cancel", row })}
            >
              Annuler ma demande
            </Button>
          )}
        </div>
      ))}
    </section>
  );
}
