import { useState, useEffect, useRef } from "react";
import { classicClaimResumeDestination, clientAuthDestination } from "@/lib/clientAuthDestination";
import { merchantAuthDestination } from "@/lib/merchantAuthDestination";
import { useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import type { AuthResponse, User as AuthUser } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, Mail, Lock, User, Eye, EyeOff, Building2, Search, Info } from "lucide-react";


type AuthMode = "login" | "signup" | "forgot";
type AuthRole = "client" | "merchant";

function confirmedAuthUser(data: AuthResponse["data"]): AuthUser | null {
  return data.session && data.user?.id && data.session.user?.id === data.user.id ? data.user : null;
}

const Auth = () => {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const intent = searchParams.get("next");
  const claimDestination = classicClaimResumeDestination(intent);
  const clientDestination = clientAuthDestination(intent);
  const isMerchantRoute = location.pathname.startsWith("/merchant") || searchParams.get("role") === "merchant";

  const [mode, setMode] = useState<AuthMode>(searchParams.get("mode") === "signup" ? "signup" : "login");
  const [role, setRole] = useState<AuthRole>(isMerchantRoute ? "merchant" : "client");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [upgradeHint, setUpgradeHint] = useState(false);
  const [claimAwaitingConfirmation, setClaimAwaitingConfirmation] = useState<string | null>(null);
  const { signIn, signUp, refreshRoles } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();

  const mounted = useRef(false);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const resetForm = (keepEmail = false) => {
    if (!keepEmail) setEmail("");
    setPassword("");
    setDisplayName("");
    setBusinessName("");
    setShowPassword(false);
    setUpgradeHint(false);
  };

  const switchMode = (newMode: AuthMode) => {
    resetForm(true);
    setClaimAwaitingConfirmation(null);
    setMode(newMode);
  };

  const runRequest = async (action: () => Promise<void>, failureTitle: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      await action();
    } catch {
      if (mounted.current) toast({
        title: failureTitle,
        description: "Impossible de confirmer cette opération. Réessayez.",
        variant: "destructive",
      });
    } finally {
      inFlight.current = false;
      if (mounted.current) setLoading(false);
    }
  };

  const enableMerchant = async (u: AuthUser) => {
    const { error } = await supabase.from("user_roles").upsert({ user_id: u.id, role: "merchant" }, {
      onConflict: "user_id,role", ignoreDuplicates: true,
    });
    if (error) throw error;
  };

  const handlePostLogin = async (u: AuthUser, targetRole: AuthRole) => {
    if (claimDestination || targetRole === "client") {
      // Signing in for a claim does not require opening a merchant workspace
      // or creating a new merchant role before the listing is reviewed.
      toast({ title: "Bienvenue!", description: "Connexion réussie." });
      navigate(claimDestination ?? clientDestination);
      return;
    }

    const [roles, businesses] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", u.id),
      supabase.from("businesses").select("id").eq("owner_user_id", u.id).limit(1),
    ]);
    if (!mounted.current) return;
    if (roles.error || businesses.error || !Array.isArray(roles.data) || !Array.isArray(businesses.data)) {
      throw new Error("Profil professionnel non confirmé");
    }
    const hasMerchant = roles.data.some(r => r.role === "merchant" || r.role === "admin");
    const goesToWorkspace = hasMerchant || businesses.data.length > 0;
    if (!hasMerchant) await enableMerchant(u);
    if (!mounted.current) return;
    await refreshRoles();
    if (!mounted.current) return;
    toast({ title: "Bienvenue!", description: goesToWorkspace
      ? "Connexion professionnelle réussie." : "Complétez votre profil professionnel." });
    navigate(goesToWorkspace ? merchantAuthDestination(intent) : "/merchant/onboarding");
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    await runRequest(async () => {
      const { data, error } = await signIn(email, password);
      if (!mounted.current) return;
      if (error) {
        const description = error.message.includes("Invalid login") ? "Courriel ou mot de passe incorrect." : error.message;
        toast({ title: "Erreur de connexion", description, variant: "destructive" });
        return;
      }
      const confirmed = confirmedAuthUser(data);
      if (!confirmed) throw new Error("Session non confirmée");
      await handlePostLogin(confirmed, role);
    }, "Connexion non confirmée");
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    if (password.length < 6) {
      toast({ title: "Erreur", description: "Mot de passe: minimum 6 caractères.", variant: "destructive" });
      return;
    }
    await runRequest(async () => {
      const name = role === "merchant" ? (displayName || businessName) : displayName;
      const { data, error } = await signUp(email, password, name);
      if (!mounted.current) return;
      if (error) {
        if (error.message.includes("already registered") && role === "merchant") {
          switchMode("login");
          setUpgradeHint(true);
          toast({ title: "Compte existant détecté",
            description: "Ce courriel a déjà un compte. Connectez-vous pour ajouter votre profil professionnel." });
          return;
        }
        const description = error.message.includes("already registered")
          ? "Ce courriel est déjà utilisé. Connectez-vous plutôt." : error.message;
        toast({ title: "Erreur d'inscription", description, variant: "destructive" });
        return;
      }

      const confirmed = confirmedAuthUser(data);
      if (!confirmed) {
        if (!data.user || data.session) throw new Error("Inscription non confirmée");
        switchMode("login");
        if (claimDestination) {
          setClaimAwaitingConfirmation(claimDestination);
        } else {
          toast({ title: "Confirmez votre courriel",
            description: "Si vous avez reçu un lien de confirmation, ouvrez-le pour activer votre compte QMAPS." });
        }
        return;
      }

      if (role === "merchant" && !claimDestination) {
        await enableMerchant(confirmed);
        if (!mounted.current) return;
        await refreshRoles();
        if (!mounted.current) return;
        toast({ title: "Compte pro créé!", description: "Complétez votre profil professionnel." });
        navigate("/merchant/onboarding");
      } else {
        toast({ title: "Compte créé!", description: "Bienvenue sur QMAPS." });
        navigate(clientDestination);
      }
    }, "Inscription non confirmée");
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || inFlight.current) return;
    await runRequest(async () => {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (!mounted.current) return;
      if (error) {
        toast({ title: "Erreur", description: error.message, variant: "destructive" });
      } else {
        toast({ title: "Demande de réinitialisation reçue", description: "Vérifiez votre boîte de réception." });
        switchMode("login");
      }
    }, "Réinitialisation non confirmée");
  };

  return (
    <div className="min-h-screen bg-background max-w-lg mx-auto">
      <div className="px-4 pt-4">
        <button onClick={() => navigate("/")} className="w-9 h-9 rounded-full bg-card border border-border flex items-center justify-center">
          <ArrowLeft size={18} className="text-foreground" />
        </button>
      </div>

      <div className="px-6 pt-6">
        <h1 className="font-heading text-3xl font-bold text-foreground">
          Q<span className="text-primary">Maps</span>
        </h1>
        <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Compte QMaps · écosystème GROUPE TAKATAK
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          Choisissez votre type de compte. À terme, ce même compte donnera accès aux autres applications de l'écosystème.
        </p>

        {/* Role toggle */}
        <div className="mt-5 flex rounded-full bg-secondary p-1">
          <button
            disabled={loading}
            onClick={() => { setRole("client"); resetForm(); }}
            className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-full text-sm font-medium transition-all ${
              role === "client" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            <Search size={15} />
            Client
          </button>
          <button
            disabled={loading}
            onClick={() => { setRole("merchant"); resetForm(); }}
            className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-full text-sm font-medium transition-all ${
              role === "merchant" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            <Building2 size={15} />
            Professionnel
          </button>
        </div>

        <p className="text-muted-foreground mt-4 text-sm">
          {mode === "forgot" && "Réinitialisez votre mot de passe"}
          {mode === "login" && role === "client" && "Connectez-vous pour découvrir des commerces"}
          {mode === "login" && role === "merchant" && !upgradeHint && "Accédez à votre espace professionnel"}
          {mode === "login" && role === "merchant" && upgradeHint && "Connectez-vous pour activer votre profil professionnel"}
          {mode === "signup" && role === "client" && "Créez votre compte QMAPS"}
          {mode === "signup" && role === "merchant" && "Inscrivez votre entreprise sur QMAPS"}
        </p>

        {/* Merchant role explanation */}
        {role === "merchant" && !upgradeHint && (
          <div className="mt-4 rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/5 to-transparent p-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                <Building2 size={18} className="text-primary" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">Espace professionnel QMAPS</p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Créez votre profil, ajoutez votre entreprise et commencez à recevoir des clients partout au Québec.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Upgrade hint banner */}
        {upgradeHint && mode === "login" && (
          <div className="mt-3 flex items-start gap-2 bg-primary/10 border border-primary/20 rounded-xl p-3">
            <Info size={16} className="text-primary mt-0.5 shrink-0" />
            <p className="text-xs text-foreground">
              Votre compte client existe déjà. Connectez-vous avec votre mot de passe habituel pour ajouter un profil professionnel.
            </p>
          </div>
        )}


        {/* Google is optional on a self-hosted Auth server. */}
        {mode !== "forgot" && import.meta.env.VITE_QMAPS_GOOGLE_AUTH === "true" && (
          <div className="mt-6">
            <Button
              type="button"
              variant="outline"
              className="w-full rounded-full gap-2"
              disabled={loading}
              onClick={async () => {
                setLoading(true);
                const result = await supabase.auth.signInWithOAuth({
                  provider: "google",
                  options: { redirectTo: new URL(role === "client" ? clientDestination : "/merchant", window.location.origin).href },
                });
                if (result.error) {
                  toast({
                    title: "Connexion Google indisponible",
                    description: result.error.message || "Veuillez utiliser le courriel et le mot de passe.",
                    variant: "destructive",
                  });
                  setLoading(false);
                }
                // If redirected: browser is leaving — keep loading state.
                // If tokens returned: AuthProvider will pick up the session.
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.75h3.57c2.08-1.92 3.28-4.74 3.28-8.07z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.75c-.99.66-2.25 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.12c-.22-.66-.35-1.36-.35-2.12s.13-1.46.35-2.12V7.04H2.18C1.43 8.52 1 10.21 1 12s.43 3.48 1.18 4.96l3.66-2.84z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.07.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.04l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"/>
              </svg>
              Continuer avec Google
            </Button>
            <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
              <div className="h-px flex-1 bg-border" /> ou par courriel <div className="h-px flex-1 bg-border" />
            </div>
          </div>
        )}

        {mode === "login" && claimAwaitingConfirmation && claimAwaitingConfirmation === claimDestination && (
          <div role="status" className="my-4 rounded-xl border border-primary/20 bg-primary/10 p-3 text-sm text-foreground">
            <p className="font-semibold">Confirmez votre courriel</p>
            <p className="mt-1">
              Si vous avez reçu un lien de confirmation, ouvrez-le en gardant cet onglet ouvert.
              Revenez ensuite ici et connectez-vous pour reprendre la revendication de cette fiche.
            </p>
          </div>
        )}

        {/* Login form */}
        {mode === "login" && (
          <form onSubmit={handleLogin} className="mt-2 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Courriel{role === "merchant" ? " professionnel" : ""}</Label>
              <div className="relative">
                <Mail size={16} className="absolute left-3 top-3 text-muted-foreground" />
                <Input id="email" type="email" placeholder={role === "merchant" ? "pro@entreprise.com" : "vous@exemple.com"} value={email} onChange={(e) => setEmail(e.target.value)} className="pl-10" required />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Mot de passe</Label>
              <div className="relative">
                <Lock size={16} className="absolute left-3 top-3 text-muted-foreground" />
                <Input id="password" type={showPassword ? "text" : "password"} placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} className="pl-10 pr-10" required minLength={6} />
                <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-3 text-muted-foreground">
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <div className="flex justify-end">
              <button type="button" disabled={loading} onClick={() => switchMode("forgot")} className="text-xs text-primary font-medium">Mot de passe oublié?</button>
            </div>
            <Button type="submit" className="w-full rounded-full" disabled={loading}>
              {loading ? "Connexion..." : upgradeHint ? "Se connecter et devenir pro" : role === "merchant" ? "Connexion professionnelle" : "Se connecter"}
            </Button>
          </form>
        )}

        {/* Signup form */}
        {mode === "signup" && (
          <form onSubmit={handleSignup} className="mt-6 space-y-4">
            {role === "merchant" && (
              <div className="space-y-2">
                <Label>Nom de l'entreprise</Label>
                <div className="relative">
                  <Building2 size={16} className="absolute left-3 top-3 text-muted-foreground" />
                  <Input placeholder="Ex: Café Montréal" value={businessName} onChange={(e) => setBusinessName(e.target.value)} className="pl-10" />
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label>{role === "merchant" ? "Nom du propriétaire" : "Nom d'affichage"}</Label>
              <div className="relative">
                <User size={16} className="absolute left-3 top-3 text-muted-foreground" />
                <Input placeholder="Votre nom" value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="pl-10" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="signup-email">Courriel</Label>
              <div className="relative">
                <Mail size={16} className="absolute left-3 top-3 text-muted-foreground" />
                <Input id="signup-email" type="email" placeholder={role === "merchant" ? "pro@entreprise.com" : "vous@exemple.com"} value={email} onChange={(e) => setEmail(e.target.value)} className="pl-10" required />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="signup-password">Mot de passe</Label>
              <div className="relative">
                <Lock size={16} className="absolute left-3 top-3 text-muted-foreground" />
                <Input id="signup-password" type={showPassword ? "text" : "password"} placeholder="Min. 6 caractères" value={password} onChange={(e) => setPassword(e.target.value)} className="pl-10 pr-10" required minLength={6} />
                <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-3 text-muted-foreground">
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <Button type="submit" className="w-full rounded-full" disabled={loading}>
              {loading ? "Inscription..." : role === "merchant" ? "Créer mon compte pro" : "S'inscrire"}
            </Button>
          </form>
        )}

        {/* Forgot password */}
        {mode === "forgot" && (
          <form onSubmit={handleForgotPassword} className="mt-6 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="forgot-email">Courriel</Label>
              <div className="relative">
                <Mail size={16} className="absolute left-3 top-3 text-muted-foreground" />
                <Input id="forgot-email" type="email" placeholder="vous@exemple.com" value={email} onChange={(e) => setEmail(e.target.value)} className="pl-10" required />
              </div>
            </div>
            <Button type="submit" className="w-full rounded-full" disabled={loading}>
              {loading ? "Envoi..." : "Envoyer le lien de réinitialisation"}
            </Button>
          </form>
        )}

        {/* Switch links */}
        <div className="mt-6 text-center space-y-2">
          {mode === "login" && !upgradeHint && (
            <button disabled={loading} onClick={() => switchMode("signup")} className="text-sm text-primary font-medium block mx-auto">
              {role === "merchant" ? "Pas encore de compte pro? S'inscrire" : "Pas de compte? S'inscrire"}
            </button>
          )}
          {mode === "signup" && (
            <button disabled={loading} onClick={() => switchMode("login")} className="text-sm text-primary font-medium block mx-auto">
              Déjà un compte? Se connecter
            </button>
          )}
          {mode === "forgot" && (
            <button disabled={loading} onClick={() => switchMode("login")} className="text-sm text-primary font-medium block mx-auto">
              Retour à la connexion
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default Auth;
