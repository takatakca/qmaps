import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import BottomNav from "@/components/BottomNav";
import { Button } from "@/components/ui/button";
import { clearPrivacyConsent } from "@/lib/privacyConsent";

export default function PrivacySettings() {
  return (
    <main className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <header className="sticky top-0 z-20 bg-primary text-primary-foreground flex items-center gap-3 px-4 py-3">
        <Link to="/settings" aria-label="Retour aux paramètres">
          <ArrowLeft size={22} aria-hidden="true" />
        </Link>
        <h1 className="font-heading text-lg font-bold">Paramètres de confidentialité</h1>
      </header>

      <section className="space-y-3 px-4 py-5" aria-labelledby="privacy-consent">
        <h2 id="privacy-consent" className="font-heading text-base font-bold">Consentement optionnel</h2>
        <p className="text-sm text-muted-foreground">
          Vous pouvez revoir en tout temps vos choix pour la mesure d’utilisation et les placements sponsorisés.
          Les fonctions nécessaires de connexion et de sécurité restent actives.
        </p>
        <Button type="button" variant="outline" onClick={clearPrivacyConsent}>
          Modifier mes choix de consentement
        </Button>
      </section>

      <section className="space-y-2 border-t border-border px-4 py-5" aria-labelledby="privacy-options">
        <h2 id="privacy-options" className="font-heading text-base font-bold">Autres réglages non disponibles</h2>
        <p className="text-sm text-muted-foreground">Vous ne pouvez pas modifier ces choix depuis cette page. Ils ne sont pas présentés comme modifiables tant qu’un contrôle réel n’existe pas.</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>La recherche de votre profil et la visibilité de vos favoris</li>
          <li>Le contact par les commerces</li>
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
