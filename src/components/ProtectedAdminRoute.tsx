import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";

interface Props {
  children: React.ReactNode;
}

const ProtectedAdminRoute = ({ children }: Props) => {
  const { user, loading, rolesLoading, rolesUnavailable, isAdmin, refreshRoles } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    if (loading || rolesLoading || rolesUnavailable) return;
    if (!user) {
      navigate(pathname === "/console" ? "/auth?next=console" : "/auth", { replace: true });
      return;
    }
    if (!isAdmin) {
      navigate("/");
    }
  }, [user, loading, rolesLoading, rolesUnavailable, isAdmin, navigate, pathname]);

  if (loading || rolesLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="text-muted-foreground">Vérification de l'accès...</p>
      </div>
    );
  }

  if (user && rolesUnavailable) {
    return <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-4">
      <p role="alert">Impossible de vérifier l’accès à l’administration.</p>
      <Button type="button" variant="outline" onClick={() => void refreshRoles(user.id).catch(() => undefined)}>
        Réessayer
      </Button>
    </div>;
  }

  if (!user || !isAdmin) return null;
  return <>{children}</>;
};

export default ProtectedAdminRoute;
