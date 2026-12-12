import LegalPageLayout, { type LegalLang } from "@/components/LegalPageLayout";

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="space-y-2">
    <h2 className="font-heading text-base font-bold text-foreground">{title}</h2>
    <div className="space-y-2 text-muted-foreground">{children}</div>
  </section>
);

const renderEn = () => (
  <>
    <p className="text-foreground">
      QMAPS keeps necessary sign-in and security storage active. Usage analytics and sponsored-placement
      measurement stay off until you make an explicit optional-consent choice. We do not use third-party advertising cookies.
    </p>
    <Section title="🗂 Local storage">
      <p>QMAPS stores small preferences in your browser's local storage (e.g. selected language for legal pages, distance units, recent searches). This data never leaves your device unless you sign in.</p>
    </Section>
    <Section title="🔐 Authentication session">
      <p>The authentication service stores a necessary session token in your browser to keep you signed in. This storage is required for the account service and is not used for advertising.</p>
    </Section>
    <Section title="📊 Recommendation events">
      <p>If you consent to usage analytics, QMAPS may record business views, searches and recommendation interactions to improve suggestions. Before consent, these events and the optional recommendation session identifier are not created.</p>
    </Section>
    <Section title="📣 Sponsored listings">
      <p>If you consent to sponsored-placement measurement, QMAPS records impressions and clicks for merchant reporting and fraud prevention. No external ad network profile is created.</p>
    </Section>
    <Section title="💳 Billing">
      <p>Stripe handles billing data. QMAPS does not store full credit card numbers and only retains invoice references.</p>
    </Section>
    <Section title="🚫 No third-party ad cookies">
      <p>QMAPS does not load third-party advertising or cross-site tracking cookies at this stage.</p>
    </Section>
    <Section title="🧹 Clearing your data">
      <p>You can clear your local recommendation history from Settings &gt; Clear history (when available). You can also clear your browser's site data at any time.</p>
    </Section>
  </>
);

const renderFr = () => (
  <>
    <p className="text-foreground">
      QMAPS garde actif le stockage nécessaire à la connexion et à la sécurité. La mesure d’utilisation
      et celle des placements sponsorisés restent désactivées jusqu’à votre choix explicite. Nous n'utilisons pas de témoins publicitaires tiers.
    </p>
    <Section title="🗂 Stockage local">
      <p>QMAPS conserve de petites préférences dans le stockage local de votre navigateur (langue choisie pour les pages légales, unités de distance, recherches récentes). Ces données ne quittent pas votre appareil sans connexion.</p>
    </Section>
    <Section title="🔐 Session d'authentification">
      <p>Le service d’authentification conserve un jeton de session nécessaire dans votre navigateur pour vous garder connecté. Ce stockage est requis pour le compte et n’est pas utilisé à des fins publicitaires.</p>
    </Section>
    <Section title="📊 Événements de recommandation">
      <p>Si vous consentez à la mesure d’utilisation, QMAPS peut enregistrer les vues de commerces, recherches et interactions de recommandation afin d’améliorer les suggestions. Avant consentement, ces événements et l’identifiant optionnel de session de recommandation ne sont pas créés.</p>
    </Section>
    <Section title="📣 Annonces sponsorisées">
      <p>Si vous consentez à la mesure des placements sponsorisés, QMAPS enregistre leurs impressions et clics pour les rapports commerçants et la prévention de la fraude. Aucun profil sur un réseau publicitaire externe n'est créé.</p>
    </Section>
    <Section title="💳 Facturation">
      <p>Stripe gère les données de facturation. QMAPS ne stocke pas les numéros complets de cartes et ne conserve que des références de facture.</p>
    </Section>
    <Section title="🚫 Aucun témoin publicitaire tiers">
      <p>QMAPS ne charge pas de témoins publicitaires tiers ni de témoins de suivi inter-sites à ce stade.</p>
    </Section>
    <Section title="🧹 Effacer vos données">
      <p>Vous pouvez effacer votre historique de recommandations depuis Paramètres &gt; Effacer l'historique (lorsque disponible). Vous pouvez aussi vider les données du site dans votre navigateur en tout temps.</p>
    </Section>
  </>
);

const Cookies = () => (
  <LegalPageLayout
    title={{ en: "Cookies & Tracking", fr: "Témoins et suivi" }}
    description={{
      en: "How QMAPS uses local storage, session tokens and event logs.",
      fr: "Comment QMAPS utilise le stockage local, les jetons de session et les journaux d'événements.",
    }}
    canonicalPath="/cookies"
    lastUpdated="2026-12-10"
    reviewHistory={[
      { date: "2026-12-10", en: "Optional analytics and sponsored measurement now require explicit consent.", fr: "La mesure d’utilisation et des placements sponsorisés exige maintenant un consentement explicite." },
      { date: "2026-04-25", en: "Initial cookies and tracking disclosure.", fr: "Divulgation initiale sur les témoins et le suivi." },
    ]}
  >
    {(lang: LegalLang) => (lang === "fr" ? renderFr() : renderEn())}
  </LegalPageLayout>
);

export default Cookies;
