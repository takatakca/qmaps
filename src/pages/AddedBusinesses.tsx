import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Store } from "lucide-react";
import BottomNav from "@/components/BottomNav";
import { Button } from "@/components/ui/button";

const AddedBusinesses = () => {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="sticky top-0 z-20 bg-primary text-primary-foreground flex items-center gap-3 px-4 py-3">
        <button type="button" aria-label="Retour" onClick={() => navigate(-1)}><ArrowLeft aria-hidden="true" size={22} /></button>
        <h1 className="font-heading text-lg font-bold">Commerces ajoutés</h1>
      </div>

      <div className="flex flex-col items-center justify-center py-32 px-8">
        <Store aria-hidden="true" size={48} className="text-muted-foreground mb-4" />
        <h2 className="text-lg font-bold text-foreground mb-2 text-center">Historique des ajouts non disponible</h2>
        <p className="text-sm text-muted-foreground text-center">
          Cet espace n’affiche pas l’historique de vos ajouts. Pour retrouver une fiche, recherchez le nom du commerce dans l’annuaire.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild><Link to="/search">Chercher dans l’annuaire</Link></Button>
          <Button asChild variant="outline"><Link to="/add-business">Ajouter un commerce</Link></Button>
        </div>
      </div>

      <BottomNav />
    </div>
  );
};

export default AddedBusinesses;
