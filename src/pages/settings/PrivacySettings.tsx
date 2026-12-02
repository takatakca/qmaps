import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import BottomNav from "@/components/BottomNav";

export default function PrivacySettings() {
  return (
    <main className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <header className="sticky top-0 z-20 bg-primary text-primary-foreground flex items-center gap-3 px-4 py-3">
        <Link to="/settings" aria-label="Retour aux paramètres">
          <ArrowLeft size={22} aria-hidden="true" />
        </Link>
        <h1 className="font-heading text-lg font-bold">Paramètres de confidentialité</h1>
      </header>

      <section className="space-y-2 px-4 py-5" aria-labelledby="privacy-options">
        <h2 id="privacy-options" className="font-heading text-base font-bold">Réglages non disponibles</h2>
        <p className="text-sm text-muted-foreground">Vous ne pouvez pas modifier ces choix depuis cette page.</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>La recherche de votre profil et la visibilité de vos favoris</li>
          <li>Le contact par les commerces</li>
          <li>Le ciblage de publicités hors QMAPS</li>
          <li>Les informations affichées aux commerces</li>
        </ul>
      </section>

      <nav aria-label="Confidentialité et soutien" className="flex flex-col items-start gap-3 border-t border-border px-4 py-5 text-sm">
        <Link to="/privacy" className="text-primary underline">Lire la politique de confidentialité</Link>
        <Link to="/settings/delete-account" className="text-primary underline">Gérer la fermeture du compte</Link>
        <Link to="/support-policy" className="text-primary underline">Consulter le soutien</Link>
      </nav>

      <BottomNav />
    </main>
  );
}
