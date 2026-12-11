import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  CONSENT_EVENT,
  readPrivacyConsent,
  savePrivacyConsent,
} from "@/lib/privacyConsent";

type Lang = "fr" | "en";

const copy = {
  fr: {
    title: "Vos choix de confidentialité",
    intro: "Les fonctions nécessaires restent actives. Les mesures d’utilisation et de publicité restent bloquées tant que vous ne les autorisez pas.",
    necessary: "Nécessaire",
    necessaryInfo: "Connexion, sécurité et préférences indispensables.",
    analytics: "Mesure d’utilisation",
    analyticsInfo: "Vues, recherches et interactions pour améliorer QMAPS.",
    marketing: "Mesure des placements sponsorisés",
    marketingInfo: "Impressions et clics des placements QMAPS, sans réseau publicitaire tiers.",
    customize: "Personnaliser",
    save: "Enregistrer mes choix",
    reject: "Refuser les optionnels",
    accept: "Accepter tout",
    privacy: "Confidentialité",
    cookies: "Témoins et suivi",
    language: "English",
  },
  en: {
    title: "Your privacy choices",
    intro: "Necessary features stay active. Usage measurement and advertising measurement remain blocked until you allow them.",
    necessary: "Necessary",
    necessaryInfo: "Sign-in, security and essential preferences.",
    analytics: "Usage analytics",
    analyticsInfo: "Views, searches and interactions used to improve QMAPS.",
    marketing: "Sponsored placement measurement",
    marketingInfo: "QMAPS sponsored impressions and clicks, with no third-party ad network.",
    customize: "Customize",
    save: "Save my choices",
    reject: "Reject optional",
    accept: "Accept all",
    privacy: "Privacy",
    cookies: "Cookies & tracking",
    language: "Français",
  },
} as const;

function preferredLanguage(): Lang {
  if (typeof navigator === "undefined") return "fr";
  return navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en";
}

export default function PrivacyConsentBanner() {
  const [visible, setVisible] = useState(() => readPrivacyConsent() === null);
  const [expanded, setExpanded] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [lang, setLang] = useState<Lang>(preferredLanguage);
  const t = copy[lang];

  useEffect(() => {
    const sync = () => {
      const current = readPrivacyConsent();
      setVisible(current === null);
      if (current) {
        setAnalytics(current.analytics);
        setMarketing(current.marketing);
      }
    };
    window.addEventListener(CONSENT_EVENT, sync);
    return () => window.removeEventListener(CONSENT_EVENT, sync);
  }, []);

  if (!visible) return null;

  const commit = (choice: { analytics: boolean; marketing: boolean }) => {
    savePrivacyConsent(choice);
    setVisible(false);
  };

  return (
    <section
      className="fixed inset-x-3 bottom-3 z-[100] mx-auto max-w-lg rounded-2xl border border-border bg-background p-4 shadow-2xl"
      aria-labelledby="privacy-consent-title"
      role="region"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="privacy-consent-title" className="font-heading text-base font-bold text-foreground">
            {t.title}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t.intro}</p>
        </div>
        <button
          type="button"
          className="shrink-0 text-xs font-semibold text-primary underline"
          onClick={() => setLang(current => current === "fr" ? "en" : "fr")}
        >
          {t.language}
        </button>
      </div>

      {expanded && (
        <div className="mt-4 space-y-3 rounded-xl border border-border p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">{t.necessary}</p>
              <p className="text-xs text-muted-foreground">{t.necessaryInfo}</p>
            </div>
            <span className="text-xs font-semibold text-muted-foreground" aria-label="Toujours actif">✓</span>
          </div>
          <label className="flex cursor-pointer items-start justify-between gap-3">
            <span>
              <span className="block text-sm font-semibold text-foreground">{t.analytics}</span>
              <span className="block text-xs text-muted-foreground">{t.analyticsInfo}</span>
            </span>
            <input
              type="checkbox"
              className="mt-1 h-4 w-4"
              checked={analytics}
              onChange={event => setAnalytics(event.target.checked)}
            />
          </label>
          <label className="flex cursor-pointer items-start justify-between gap-3">
            <span>
              <span className="block text-sm font-semibold text-foreground">{t.marketing}</span>
              <span className="block text-xs text-muted-foreground">{t.marketingInfo}</span>
            </span>
            <input
              type="checkbox"
              className="mt-1 h-4 w-4"
              checked={marketing}
              onChange={event => setMarketing(event.target.checked)}
            />
          </label>
          <Button type="button" className="w-full" onClick={() => commit({ analytics, marketing })}>
            {t.save}
          </Button>
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" onClick={() => commit({ analytics: false, marketing: false })}>
          {t.reject}
        </Button>
        <Button type="button" variant="outline" onClick={() => commit({ analytics: true, marketing: true })}>
          {t.accept}
        </Button>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          className="font-semibold text-primary underline"
          onClick={() => setExpanded(value => !value)}
          aria-expanded={expanded}
        >
          {t.customize}
        </button>
        <span className="flex gap-3">
          <Link className="text-primary underline" to="/privacy">{t.privacy}</Link>
          <Link className="text-primary underline" to="/cookies">{t.cookies}</Link>
        </span>
      </div>
    </section>
  );
}
