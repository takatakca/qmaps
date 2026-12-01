import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Copy, ExternalLink } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { buildCanonicalUrl } from "@/lib/seo";

const publicUrl = buildCanonicalUrl("/");

const QRCode = () => {
  const [feedback, setFeedback] = useState<"copied" | "unavailable" | null>(null);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setFeedback("copied");
    } catch {
      setFeedback("unavailable");
    }
  }

  return (
    <main className="min-h-screen bg-background max-w-lg mx-auto">
      <Link to="/profile" className="inline-flex min-h-11 items-center gap-2 px-4 text-sm font-medium">
        <ArrowLeft size={18} aria-hidden="true" /> Retour au profil
      </Link>

      <section className="flex flex-col items-center px-6 py-8 text-center">
        <h1 className="font-heading text-2xl font-bold">Partager QMAPS</h1>
        <p className="mt-2 max-w-xs text-sm text-muted-foreground">
          Ce code QR ouvre le site QMAPS. Votre profil reste privé.
        </p>
        <QRCodeSVG
          title="Code QR vers l’accueil de QMAPS"
          value={publicUrl}
          size={216}
          marginSize={4}
          level="M"
          className="my-6 h-auto max-w-full rounded-lg"
        />
        <Button type="button" className="gap-2" onClick={copyLink}>
          <Copy size={16} aria-hidden="true" /> Copier le lien
        </Button>
        <a href={publicUrl} className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary underline">
          Ouvrir QMAPS <ExternalLink size={15} aria-hidden="true" />
        </a>
        <p role="status" className="max-w-xs text-sm text-muted-foreground">
          {feedback === "copied" && "Lien copié."}
          {feedback === "unavailable" && "Copie indisponible. Ouvrez QMAPS pour partager l’adresse."}
        </p>
      </section>
    </main>
  );
};

export default QRCode;
