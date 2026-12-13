import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import BottomNav from "@/components/BottomNav";

export default function EmailNotifications() {
  return (
    <main className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <header className="sticky top-0 z-20 bg-card border-b border-border flex items-center gap-3 px-4 py-3">
        <Link to="/settings" aria-label="Retour aux paramètres">
          <ArrowLeft size={22} className="text-foreground" aria-hidden="true" />
        </Link>
        <h1 className="font-heading text-lg font-bold text-foreground">Notifications email</h1>
      </header>

      <div className="space-y-3 px-4 py-5 text-sm">
        <p className="text-muted-foreground">
          La gestion des notifications par courriel est indisponible dans les paramètres QMAPS.
        </p>
        <Link to="/support-policy" className="inline-block text-primary underline">
          Contacter le soutien
        </Link>
      </div>

      <BottomNav />
    </main>
  );
}
