import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  chooseMerchantBusiness,
  getSavedMerchantBusinessId,
  saveMerchantBusinessId,
} from "@/lib/merchantSelection";
import { Button } from "@/components/ui/button";
import MerchantPageHeader from "./layout/MerchantPageHeader";

export default function OwnedBusinessPanel({
  title,
  target,
  children,
}: {
  title: string;
  target?: { ownerId?: unknown; businessId?: unknown };
  children: (businessId: string, userId: string, businessActive: boolean) => React.ReactNode;
}) {
  const { user } = useAuth();
  const userId = user?.id;
  const [selection, setSelection] = useState("");
  const targetId = target?.ownerId === userId && typeof target?.businessId === "string"
    ? target.businessId
    : "";
  const validTarget = !target || !!targetId;
  const owned = useQuery({
    queryKey: target ? ["content-businesses", userId, targetId] : ["content-businesses", userId],
    enabled: !!userId && validTarget,
    refetchOnMount: target ? "always" : undefined,
    queryFn: async () => {
      const rows = supabase
        .from("businesses")
        .select("id,name,is_active")
        .eq("owner_user_id", userId);
      const { data, error } = await (targetId ? rows.eq("id", targetId) : rows.order("name"));
      if (error) throw error;
      return data;
    },
  });
  const business = target
    ? owned.data?.find((row) => row.id === targetId)
    : chooseMerchantBusiness(owned.data ?? [], selection || (userId && getSavedMerchantBusinessId(userId)));
  const unavailable = <p role="alert">Cette fiche n’est plus disponible.</p>;
  return (
    <main className="min-h-screen bg-background max-w-lg mx-auto pb-16">
      <MerchantPageHeader title={title} back="/merchant/more" />
      <section className="p-5 space-y-4">
        {!validTarget ? unavailable : owned.isError ? (
          <p role="alert">
            Impossible de charger vos commerces.{" "}
            <Button onClick={() => owned.refetch()}>Réessayer</Button>
          </p>
        ) : owned.isPending || (target && !owned.isFetchedAfterMount) ? (
          <p>Chargement…</p>
        ) : !business ? (
          target ? unavailable : (
            <Link className="text-primary underline" to="/merchant/onboarding">
              Ajouter un commerce
            </Link>
          )
        ) : (
          <>
            {target ? <p>Commerce · {business.name}</p> : (
              <label className="block">
                Commerce
                <select
                  className="block w-full rounded-md border bg-background p-2"
                  value={business.id}
                  onChange={(e) => {
                    setSelection(e.target.value);
                    saveMerchantBusinessId(userId, e.target.value);
                  }}
                >
                  {owned.data.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!business.is_active && (
              <p className="text-sm">Cette fiche est en brouillon.</p>
            )}
            <div key={userId + business.id}>
              {children(business.id, userId, business.is_active === true)}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
