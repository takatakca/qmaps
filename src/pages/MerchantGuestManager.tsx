import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import OwnedBusinessPanel from "@/components/merchant/OwnedBusinessPanel";
import { supabase } from "@/integrations/supabase/client";
import type { TablesUpdate } from "@/integrations/supabase/types";
import {
  guestServices,
  guestDescription,
  statusLabel,
  changeGuestStatus,
  type GuestRequest,
} from "@/lib/guestRequests";
import { Button } from "@/components/ui/button";

const PAGE_SIZE = 20;
const REQUEST_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const REQUEST_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
type QueueCursor = Pick<GuestRequest, "created_at" | "id">;

function GuestDesk({
  businessId,
  userId,
}: {
  businessId: string;
  userId: string;
}) {
  const cache = useQueryClient();
  const [pages, setPages] = useState<QueueCursor[]>([]);
  const after = pages.at(-1);
  const queueKey = ["guest-queue", businessId, userId] as const;
  const settings = useQuery({
    queryKey: ["guest-services", businessId, userId],
    queryFn: () => guestServices(businessId),
  });
  const queue = useQuery({
    queryKey: [...queueKey, after],
    refetchInterval: 30000,
    queryFn: async ({ signal }) => {
      let query = supabase
        .from("guest_requests")
        .select("*")
        .eq("business_id", businessId)
        .in("status", ["pending", "accepted"])
        .order("created_at")
        .order("id")
        .limit(PAGE_SIZE + 1);
      if (after) {
        const { created_at: time, id } = after;
        query = query.or(`created_at.gt.${time},and(created_at.eq.${time},id.gt.${id})`);
      }
      const { data, error } = await query.abortSignal(signal);
      if (error || !Array.isArray(data)) throw new Error("Liste des demandes non confirmée");
      const rows = data.slice(0, PAGE_SIZE);
      const last = data.length > PAGE_SIZE ? rows.at(-1) : undefined;
      if (last && (!REQUEST_ID.test(last.id) || !REQUEST_TIME.test(last.created_at) ||
          !Number.isFinite(Date.parse(last.created_at)))) throw new Error("Page suivante non confirmée");
      return { rows, next: last ? { created_at: last.created_at, id: last.id } : null };
    },
  });
  const next = queue.data?.next;
  const config = useMutation({
    mutationFn: async (field: "reservations" | "waitlist") => {
      const table = supabase.from("guest_services");
      const values: TablesUpdate<"guest_services"> = { [field]: !settings.data?.[field] };
      const result = settings.data
        ? await table
            .update(values)
            .eq("business_id", businessId)
            .select("business_id")
            .single()
        : await table
            .insert({ business_id: businessId, ...values })
            .select("business_id")
            .single();
      if (result.error) throw result.error;
    },
    onSettled: () =>
      cache.invalidateQueries({ queryKey: ["guest-services", businessId] }),
  });
  const transition = useMutation({
    mutationFn: ({
      row,
      status,
    }: {
      row: GuestRequest;
      status: GuestRequest["status"];
    }) => changeGuestStatus(row, status),
    onSuccess: () => setPages([]),
    onSettled: () => cache.invalidateQueries({ queryKey: queueKey }),
  });
  return (
    <div className="space-y-4">
      <h2 className="font-semibold">Demandes acceptées sur la fiche</h2>
      {settings.isError ? (
        <Button onClick={() => settings.refetch()}>
          Réessayer de charger les réglages
        </Button>
      ) : (
        <div className="space-y-2">
          {(["reservations", "waitlist"] as const).map((field) => (
            <label key={field} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!settings.data?.[field]}
                disabled={settings.isPending || config.isPending}
                onChange={() => config.mutate(field)}
              />
              {field === "reservations"
                ? "Réservations sur demande"
                : "Liste d’attente"}
            </label>
          ))}
        </div>
      )}
      {config.isError && (
        <p role="alert">Le réglage n’a pas pu être enregistré.</p>
      )}
      <h2 className="font-semibold">Demandes en cours</h2>
      {queue.isPending ? (
        <p>Chargement…</p>
      ) : queue.isError ? (
        <Button onClick={() => queue.refetch()}>Recharger les demandes</Button>
      ) : !queue.data.rows.length ? (
        <p>Aucune demande sur cette page.</p>
      ) : (
        queue.data.rows.map((row) => (
          <article key={row.id} className="rounded-xl border p-3 space-y-2">
            <h3 className="font-semibold">{row.guest_name}</h3>
            <p>{guestDescription(row)}</p>
            <p>{statusLabel[row.status]}</p>
            <div className="flex flex-wrap gap-2">
              {(row.status === "pending"
                ? (["accepted", "declined"] as const)
                : (["completed", "cancelled"] as const)
              ).map((status) => (
                <Button
                  key={status}
                  variant="outline"
                  disabled={transition.isPending}
                  onClick={() => transition.mutate({ row, status })}
                >
                  {
                    {
                      accepted: "Accepter",
                      declined: "Refuser",
                      completed: "Terminer",
                      cancelled: "Annuler",
                    }[status]
                  }
                </Button>
              ))}
            </div>
          </article>
        ))
      )}
      {transition.isError && (
        <p role="alert">
          La demande a changé ou l’enregistrement a échoué. Vérifiez son état.
        </p>
      )}
      {(after || next) && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={!after || transition.isPending}
            onClick={() => setPages(pages.slice(0, -1))}
          >
            Précédent
          </Button>
          <Button
            variant="outline"
            disabled={!next || queue.isError || transition.isPending}
            onClick={() => { if (next) setPages([...pages, next]); }}
          >
            Suivant
          </Button>
        </div>
      )}
    </div>
  );
}

export default function MerchantGuestManager() {
  return (
    <OwnedBusinessPanel title="Réservations et liste d’attente">
      {(businessId, userId) => (
        <GuestDesk businessId={businessId} userId={userId} />
      )}
    </OwnedBusinessPanel>
  );
}
