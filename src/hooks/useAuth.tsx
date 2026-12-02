import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { AuthResponse, User, Session } from "@supabase/supabase-js";

type AppRole = "user" | "merchant" | "admin";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  roles: AppRole[];
  rolesLoading: boolean;
  rolesUnavailable: boolean;
  isMerchant: boolean;
  isAdmin: boolean;
  signUp: (email: string, password: string, displayName?: string) => Promise<AuthResponse>;
  signIn: (email: string, password: string) => Promise<AuthResponse>;
  signOut: () => Promise<void>;
  refreshRoles: (expectedUserId?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const NO_ROLES: AppRole[] = [];
// No state means the current role read has not settled. A null result is a failed read, never a verified denial.
type RoleState = { ownerId: string; roles: AppRole[] | null } | null;

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  // A role applies only to the exact account for which it was loaded.
  const [roleState, setRoleState] = useState<RoleState>(null);
  const activeOwnerId = useRef<string | null>(null);
  const roleRequestVersion = useRef(0);

  const fetchRoles = async (userId: string): Promise<void> => {
    const version = ++roleRequestVersion.current;
    const current = () => activeOwnerId.current === userId && roleRequestVersion.current === version;
    try {
      const { data, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", userId);
      if (!current()) return;
      if (error || !Array.isArray(data)) {
        setRoleState({ ownerId: userId, roles: null });
        return;
      }
      setRoleState({ ownerId: userId, roles: data.map(row => row.role as AppRole) });
    } catch (error) {
      if (!current()) return;
      setRoleState({ ownerId: userId, roles: null });
      throw error;
    }
  };

  const refreshRoles = async (expectedUserId?: string) => {
    const userId = activeOwnerId.current;
    if (!userId || (expectedUserId !== undefined && expectedUserId !== userId)) return;
    if (expectedUserId !== undefined) {
      setRoleState(previous => previous?.ownerId === userId && previous.roles === null ? null : previous);
    }
    await fetchRoles(userId);
  };

  useEffect(() => {
    let disposed = false;
    let receivedAuthEvent = false;
    const applySession = (next: Session | null) => {
      if (disposed) return;
      const nextUserId = next?.user.id ?? null;
      if (activeOwnerId.current !== nextUserId) {
        activeOwnerId.current = nextUserId;
        roleRequestVersion.current += 1;
        setRoleState(null);
      }
      setSession(next);
      setUser(next?.user ?? null);
      setLoading(false);
      if (nextUserId) {
        // Supabase API calls must not be awaited inside onAuthStateChange.
        setTimeout(() => {
          if (!disposed && activeOwnerId.current === nextUserId) {
            void fetchRoles(nextUserId).catch(() => {
              // Deny privileges until a later successful role refresh.
            });
          }
        }, 0);
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      receivedAuthEvent = true;
      applySession(next);
    });
    void supabase.auth.getSession()
      .then(({ data: { session: initial } }) => {
        // A stale bootstrap session must not restore a logged-out account.
        if (!receivedAuthEvent) applySession(initial);
      })
      .catch(() => {
        if (!receivedAuthEvent) applySession(null);
      });

    return () => {
      disposed = true;
      roleRequestVersion.current += 1;
      subscription.unsubscribe();
    };
  }, []);

  const signUp = async (email: string, password: string, displayName?: string) => {
    return supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: window.location.origin,
        data: { display_name: displayName },
      },
    });
  };

  const signIn = (email: string, password: string) =>
    supabase.auth.signInWithPassword({ email, password });

  const signOut = async () => {
    // Prevent a pending role lookup from restoring privilege after sign-out.
    activeOwnerId.current = null;
    roleRequestVersion.current += 1;
    setRoleState(null);
    await supabase.auth.signOut();
  };

  const currentRoleState = user && roleState?.ownerId === user.id ? roleState : null;
  const roles = currentRoleState?.roles ?? NO_ROLES;
  const rolesLoading = !!user && currentRoleState === null;
  const rolesUnavailable = currentRoleState?.roles === null;
  const isMerchant = roles.includes("merchant") || roles.includes("admin");
  const isAdmin = roles.includes("admin");

  return (
    <AuthContext.Provider value={{ user, session, loading, roles, rolesLoading, rolesUnavailable, isMerchant, isAdmin, signUp, signIn, signOut, refreshRoles }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};
