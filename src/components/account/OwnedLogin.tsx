import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ownedApi, ownedApiWithDeadline, QmapsRequestError, type QmapsUser } from "@/lib/ownedApi";

type Mode = "login" | "register" | "recover";
type RecoveryReceipt = { code: string } | "unconfirmed";
const recoveryCodePattern = /^[A-Za-z0-9_-]{43}$/;
export default function OwnedLogin({ onReady, onRecoveryFlowChange, initialMode = "login" }: {
  onReady: () => void;
  onRecoveryFlowChange?: (active: boolean) => void;
  initialMode?: "login" | "register";
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [handle, setHandle] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [receipt, setReceipt] = useState<RecoveryReceipt | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [handleToVerify, setHandleToVerify] = useState<string | null>(null);
  const pending = useRef(false);
  const loginRequest = useRef<AbortController | null>(null);
  useEffect(() => () => loginRequest.current?.abort(), []);

  const change = (next: Mode) => {
    if (pending.current) return;
    setMode(next);
    setError("");
    setHandleToVerify(null);
    setCode("");
    setPassword("");
  };
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setHandleToVerify(null);
    const recoveryFlow = mode !== "login";
    const request = recoveryFlow ? null : new AbortController();
    loginRequest.current = request;
    let recoveryScreenOpened = false;
    if (recoveryFlow) onRecoveryFlowChange?.(true);
    try {
      const credentials = { handle, password, ...(mode === "recover" ? { recovery_code: code } : {}) };
      let recoveryCode: unknown;
      if (request) {
        await ownedApiWithDeadline("accounts/login", request.signal, "POST", credentials);
      } else {
        // The registration and recovery responses deliver the new code only once.
        const response = await ownedApi<{ recovery_code?: unknown } | undefined>("accounts/" + mode, "POST", credentials);
        recoveryCode = response?.recovery_code;
      }
      if (request?.signal.aborted) return;
      setPassword("");
      setCode("");
      if (recoveryFlow) {
        setReceipt(typeof recoveryCode === "string" && recoveryCodePattern.test(recoveryCode)
          ? { code: recoveryCode } : "unconfirmed");
        recoveryScreenOpened = true;
      } else onReady();
    } catch (e) {
      if (request?.signal.aborted) return;
      // A lost or invalid reply can arrive after the password change was committed.
      // Have the user verify their login before offering another recovery write.
      const refused = e instanceof QmapsRequestError && e.status >= 400 && e.status < 500 && e.status !== 408;
      if (recoveryFlow && !refused) {
        setPassword("");
        setCode("");
        setReceipt("unconfirmed");
        recoveryScreenOpened = true;
      } else {
        if (!recoveryFlow && !refused) setHandleToVerify(handle.toLowerCase().trim());
        setError(e instanceof QmapsRequestError ? e.message : "Connexion impossible");
      }
    } finally {
      loginRequest.current = null;
      if (recoveryFlow && !recoveryScreenOpened) onRecoveryFlowChange?.(false);
      pending.current = false;
      if (!request?.signal.aborted) setBusy(false);
    }
  }

  async function verifyLogin() {
    if (pending.current || handleToVerify === null) return;
    const request = new AbortController();
    loginRequest.current = request;
    pending.current = true;
    setBusy(true);
    setError("");
    const unconfirmed = "La connexion à cet identifiant n’a pas été confirmée.";
    try {
      const session = await ownedApiWithDeadline<QmapsUser>("me", request.signal);
      if (request.signal.aborted) return;
      if (typeof session?.id !== "string" || !session.id || session.handle !== handleToVerify) {
        setError(unconfirmed);
        return;
      }
      setPassword("");
      setHandleToVerify(null);
      onReady();
    } catch (e) {
      if (!request.signal.aborted) {
        setError(e instanceof QmapsRequestError && e.status === 408 ? e.message : unconfirmed);
      }
    } finally {
      loginRequest.current = null;
      pending.current = false;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  if (receipt === "unconfirmed") return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">Code de récupération non confirmé</h2>
      <p role="alert">
        Le code de récupération n’a pas été reçu. La demande a peut-être déjà abouti.
        Essayez de vous connecter avec le mot de passe que vous venez de saisir avant de refaire la demande.
      </p>
      <Button type="button" onClick={() => {
        setReceipt(null);
        change("login");
        onRecoveryFlowChange?.(false);
      }}>
        Retour à la connexion
      </Button>
    </section>
  );
  if (receipt)
    return (
      <section className="space-y-4">
        <h2 className="text-xl font-bold">
          Conservez votre code de récupération
        </h2>
        <p>
          Ce code vous permet de remplacer votre mot de passe. Gardez-le dans un
          endroit privé.
        </p>
        <output className="block select-all break-all rounded-md border p-3 font-mono">
          {receipt.code}
        </output>
        <Button
          onClick={() => {
            setReceipt(null);
            onReady();
            onRecoveryFlowChange?.(false);
          }}
        >
          J’ai enregistré mon code
        </Button>
      </section>
    );
  return (
    <form className="space-y-4" onSubmit={submit} aria-busy={busy}>
      <h2 className="text-xl font-bold">
        {mode === "register"
          ? "Créer mon compte"
          : mode === "recover"
            ? "Récupérer mon compte"
            : "Connexion par identifiant"}
      </h2>
      <div>
        <Label htmlFor="q-handle">Identifiant QMAPS</Label>
        <Input
          id="q-handle"
          required
          minLength={3}
          maxLength={40}
          autoComplete="username"
          disabled={busy}
          value={handle}
          onChange={(e) => {
            setHandle(e.target.value);
            setHandleToVerify(null);
          }}
        />
      </div>
      {mode === "recover" && (
        <div>
          <Label htmlFor="q-recovery">Code de récupération</Label>
          <Input
            id="q-recovery"
            required
            type="password"
            disabled={busy}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
      )}
      <div>
        <Label htmlFor="q-pass">
          {mode === "recover" ? "Nouveau mot de passe" : "Mot de passe"}
        </Label>
        <Input
          id="q-pass"
          type="password"
          required
          minLength={12}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          disabled={busy}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {mode !== "login" && (
          <p className="text-sm text-muted-foreground">
            12 caractères minimum.
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} type="submit">
          {busy
            ? "Patientez…"
            : mode === "register"
              ? "Créer mon compte"
              : mode === "recover"
                ? "Remplacer le mot de passe"
                : "Se connecter"}
        </Button>
        {handleToVerify !== null && (
          <Button type="button" variant="outline" disabled={busy} onClick={verifyLogin}>
            Vérifier ma connexion
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-3 text-sm">
        {mode !== "login" && (
          <button
            type="button"
            className="underline"
            disabled={busy}
            onClick={() => change("login")}
          >
            Se connecter
          </button>
        )}
        {mode !== "register" && (
          <button
            type="button"
            className="underline"
            disabled={busy}
            onClick={() => change("register")}
          >
            Créer un compte
          </button>
        )}
        {mode !== "recover" && (
          <button
            type="button"
            className="underline"
            disabled={busy}
            onClick={() => change("recover")}
          >
            Mot de passe oublié
          </button>
        )}
      </div>
    </form>
  );
}
