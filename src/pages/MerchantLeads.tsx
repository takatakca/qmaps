import { useState } from "react";
import MerchantPageHeader from "@/components/merchant/layout/MerchantPageHeader";
import { useNavigate } from "react-router-dom";
import { Inbox, MapPin, Clock, CheckCheck } from "lucide-react";
import MerchantBottomNav from "@/components/MerchantBottomNav";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useMerchantLeads } from "@/hooks/useMerchantLeads";
import { useAuth } from "@/hooks/useAuth";
import SubmitQuoteSheet from "@/components/projects/SubmitQuoteSheet";

const formatDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleDateString("fr-CA", { day: "numeric", month: "short" });
  } catch { return ""; }
};

function MerchantLeads() {
  const { user } = useAuth();
  return <MerchantLeadList key={user?.id} />;
}

function MerchantLeadList() {
  const navigate = useNavigate();
  const { leads, loading, error, refresh, hasMore, loadingMore, moreError, loadMore } = useMerchantLeads();
  const [quoteFor, setQuoteFor] = useState<string | null>(null);
  const selectedLead = quoteFor ? leads.find(lead => lead.id === quoteFor) : undefined;

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="px-4 pt-4">
        <div className="-mx-4 -mt-4 mb-4"><MerchantPageHeader title="Demandes de projet" back={-1} /></div>

        {loading ? (
          <p className="text-sm text-muted-foreground">Chargement...</p>
        ) : error ? (
          <div className="space-y-2">
            <p role="alert">{error}</p>
            <Button type="button" variant="outline" onClick={() => void refresh()}>Réessayer</Button>
          </div>
        ) : leads.length === 0 ? (
          <div className="text-center py-16">
            <Inbox size={40} className="mx-auto text-muted-foreground mb-3" />
            <p className="text-sm text-muted-foreground">{hasMore
              ? "Aucune demande correspondant à vos zones dans les lots chargés."
              : "Aucune demande pour le moment."}</p>
            <p className="text-xs text-muted-foreground mt-1">
              Configurez vos catégories et zones pour recevoir des demandes ciblées.
            </p>
            <Button className="mt-4" onClick={() => navigate("/merchant/services")}>
              Configurer mes services
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {leads.map(lead => (
              <Card key={lead.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-sm text-foreground flex-1">{lead.title}</p>
                  <Badge variant="secondary" className="text-[10px] capitalize shrink-0">{lead.urgency}</Badge>
                </div>

                {lead.category_name && (
                  <Badge variant="outline" className="text-[10px] mt-1.5">{lead.category_name}</Badge>
                )}

                {lead.description && (
                  <p className="text-xs text-muted-foreground mt-2 line-clamp-3">{lead.description}</p>
                )}

                <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px] text-muted-foreground">
                  {lead.city && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={10} /> {lead.city}
                    </span>
                  )}
                  {(lead.budget_min || lead.budget_max) && (
                    <span>{lead.budget_min ?? "?"}–{lead.budget_max ?? "?"} $</span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Clock size={10} /> {formatDate(lead.created_at)}
                  </span>
                </div>

                {lead.already_quoted ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3 rounded-full gap-1"
                    disabled
                  >
                    <CheckCheck size={14} /> Devis envoyé
                  </Button>
                ) : lead.quotableBusinessIds.length > 0 ? (
                  <Button
                    size="sm"
                    className="mt-3 rounded-full"
                    onClick={() => setQuoteFor(lead.id)}
                  >
                    Envoyer un devis
                  </Button>
                ) : <p className="mt-3 text-sm text-muted-foreground">Aucune fiche disponible pour ce devis.</p>}
              </Card>
            ))}
          </div>
        )}
        {!loading && !error && hasMore && (
          <div className="space-y-2 pt-4">
            {moreError && <p role="alert">Impossible de charger le lot suivant.</p>}
            <Button type="button" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? "Chargement…" : moreError ? "Réessayer le lot suivant" : "Voir plus de demandes"}
            </Button>
          </div>
        )}
      </div>

      {quoteFor && (
        <SubmitQuoteSheet
          open={!!quoteFor}
          onOpenChange={open => !open && setQuoteFor(null)}
          projectRequestId={quoteFor}
          availableBusinessIds={selectedLead?.quotableBusinessIds ?? []}
          availabilityKnown={!loading && !error}
          onRefreshAvailability={refresh}
          onSubmitted={refresh}
        />
      )}

      <MerchantBottomNav />
    </div>
  );
}

export default MerchantLeads;
