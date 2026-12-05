import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import BottomNav from "@/components/BottomNav";

const ClearHistory = () => {
  return (
    <main className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <header className="sticky top-0 z-20 bg-card border-b border-border flex items-center gap-3 px-4 py-3">
        <Link to="/settings" aria-label="Retour aux paramètres">
          <ArrowLeft size={22} className="text-foreground" aria-hidden="true" />
        </Link>
        <h1 className="font-heading text-lg font-bold text-foreground">Historique de recherche</h1>
      </header>

      <div className="px-4 py-4">
        <p className="text-sm text-muted-foreground">Aucun effacement n’est proposé depuis cette page.</p>
      </div>

      <nav aria-label="Confidentialité et soutien" className="flex flex-col items-start gap-3 border-t border-border px-4 py-5 text-sm">
        <Link to="/privacy" className="text-primary underline">Lire la politique de confidentialité</Link>
        <Link to="/support-policy" className="text-primary underline">Consulter le soutien</Link>
      </nav>

      <BottomNav />
    </main>
  );
};

export default ClearHistory;
