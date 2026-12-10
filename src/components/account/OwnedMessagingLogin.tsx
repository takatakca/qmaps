import OwnedLogin from "@/components/account/OwnedLogin";

export default function OwnedMessagingLogin({ onReady }: { onReady: () => void }) {
  return (
    <section className="mx-auto max-w-md space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Compte QMAPS indépendant requis</h2>
        <p className="text-sm text-muted-foreground">
          La messagerie et les notifications utilisent votre session QMAPS indépendante.
          Connectez-vous avec votre identifiant QMAPS ou créez ce compte.
        </p>
      </div>
      <OwnedLogin onReady={onReady} />
    </section>
  );
}
