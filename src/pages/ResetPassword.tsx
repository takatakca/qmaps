import { useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { classicPasswordRecovery, supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Lock, Eye, EyeOff } from "lucide-react";

const ResetPassword = () => {
  const navigate = useNavigate();
  const proof = useSyncExternalStore(classicPasswordRecovery.subscribe, classicPasswordRecovery.snapshot);
  if (proof.status === "ready") return <PasswordForm key={proof.userId} proof={proof} />;
  return (
    <div className="min-h-screen bg-background flex items-center justify-center max-w-lg mx-auto px-6">
      {proof.status === "checking" ? <p role="status">Vérification du lien de réinitialisation…</p> : (
        <div className="text-center space-y-4">
          <h1 className="font-heading text-2xl font-bold text-foreground">Lien invalide</h1>
          <p className="text-muted-foreground text-sm">Ce lien de réinitialisation est invalide ou a expiré.</p>
          <Button onClick={() => navigate("/auth")} className="rounded-full">Retour à la connexion</Button>
        </div>
      )}
    </div>
  );
};

function PasswordForm({ proof }: { proof: { status: "ready"; userId: string } }) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState("");
  const inFlight = useRef(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current || !classicPasswordRecovery.isCurrent(proof)) return;
    if (password !== confirmPassword) {
      setFailure("Les mots de passe ne correspondent pas.");
      return;
    }
    if (password.length < 6) {
      setFailure("Le mot de passe doit contenir au moins 6 caractères.");
      return;
    }
    inFlight.current = true;
    setLoading(true);
    setFailure("");
    let finishWrite: (() => void) | null = null;
    try {
      const { data: current, error: sessionError } = await supabase.auth.getUser();
      if (!classicPasswordRecovery.isCurrent(proof)) return;
      if (sessionError) throw sessionError;
      if (current?.user?.id !== proof.userId) {
        classicPasswordRecovery.consume(proof);
        return;
      }
      finishWrite = classicPasswordRecovery.beginWrite(proof);
      if (!finishWrite) return;
      const { data, error } = await supabase.auth.updateUser({ password });
      if (!classicPasswordRecovery.isCurrent(proof)) return;
      if (error || data?.user?.id !== proof.userId) throw new Error("Mise à jour non confirmée");
      classicPasswordRecovery.consume(proof);
      toast({ title: "Succès", description: "Votre mot de passe a été mis à jour." });
      navigate("/", { replace: true });
    } catch {
      if (classicPasswordRecovery.isCurrent(proof)) {
        setFailure("La mise à jour n’a pas été confirmée. Réessayez ou demandez un nouveau lien.");
      }
    } finally {
      finishWrite?.();
      inFlight.current = false;
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background max-w-lg mx-auto px-6 pt-16">
      <h1 className="font-heading text-3xl font-bold text-foreground">
        Q<span className="text-primary">Maps</span>
      </h1>
      <p className="text-muted-foreground mt-2">Choisissez votre nouveau mot de passe</p>

      <form onSubmit={handleReset} className="mt-8 space-y-4">
        <div className="space-y-2">
          <Label htmlFor="password">Nouveau mot de passe</Label>
          <div className="relative">
            <Lock size={16} className="absolute left-3 top-3 text-muted-foreground" />
            <Input id="password" type={showPassword ? "text" : "password"} placeholder="Min. 6 caractères" value={password} onChange={(e) => setPassword(e.target.value)} className="pl-10 pr-10" required minLength={6} />
            <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-3 text-muted-foreground">
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm">Confirmer le mot de passe</Label>
          <div className="relative">
            <Lock size={16} className="absolute left-3 top-3 text-muted-foreground" />
            <Input id="confirm" type={showPassword ? "text" : "password"} placeholder="Répétez le mot de passe" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="pl-10" required minLength={6} />
          </div>
        </div>
        {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
        <Button type="submit" className="w-full rounded-full" disabled={loading}>
          {loading ? "Mise à jour..." : "Réinitialiser le mot de passe"}
        </Button>
      </form>
    </div>
  );
}

export default ResetPassword;
