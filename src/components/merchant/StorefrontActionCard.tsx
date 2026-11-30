import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { merchantContentKey, publicContentUrl } from "@/lib/businessContent";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";

type Props = { userId: string; businessId: string; active: boolean };

export default function StorefrontActionCard({ userId, businessId, active }: Props) {
  const action = useQuery({
    queryKey: [...merchantContentKey(userId, businessId, "action"), "storefront"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("business_content")
        .select("title,body,link_url,is_published")
        .eq("business_id", businessId)
        .eq("kind", "action")
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    retry: false,
  });

  const row = action.data;
  const validLink = publicContentUrl(row?.link_url ?? null);
  const visible = Boolean(row?.is_published && active && validLink);
  const status = !row?.is_published
    ? "Brouillon · non visible par les clients"
    : !active
      ? "Non visible · fiche non publiée"
      : !validLink
        ? "Non visible · destination à corriger"
        : "Visible sur la fiche publique";

  return (
    <section aria-label="Appel à l’action" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h3 className="flex items-center gap-2 font-heading font-bold">
        <Megaphone size={16} className="text-primary" />
        Appel à l’action
      </h3>
      {action.isPending ? (
        <p className="text-sm text-muted-foreground">Chargement du bouton…</p>
      ) : action.isError ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm">Impossible de charger votre bouton d’action.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void action.refetch()}>
            Réessayer
          </Button>
        </div>
      ) : row ? (
        <div className="space-y-1 rounded-lg bg-accent/30 p-3">
          <p className="break-words text-sm font-medium">{row.title}</p>
          {row.body && <p className="whitespace-pre-line break-words text-sm">{row.body}</p>}
          <p className="text-xs text-muted-foreground">{status}</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Aucun bouton d’action n’est configuré pour cette fiche.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="outline" size="sm">
          <Link to="/merchant/cta" onClick={() => saveMerchantBusinessId(userId, businessId)}>
            Gérer le bouton
          </Link>
        </Button>
        {!action.isError && visible && (
          <Link to={`/business/${businessId}`} className="text-sm text-primary underline">
            Voir la fiche publique
          </Link>
        )}
      </div>
    </section>
  );
}
