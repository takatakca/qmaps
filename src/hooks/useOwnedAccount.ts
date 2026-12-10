import { useCallback, useEffect, useRef, useState } from "react";
import { ownedApi, type QmapsUser } from "@/lib/ownedApi";

type State = { loading: boolean; user: QmapsUser | null; error: boolean };

/**
 * Shared read-only view of the independent QMAPS browser session.
 * It never falls back to the Classic/Supabase identity.
 */
export function useOwnedAccount() {
  const [state, setState] = useState<State>({ loading: true, user: null, error: false });
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const ticket = ++generation.current;
    setState({ loading: true, user: null, error: false });
    try {
      const user = await ownedApi<QmapsUser>("me", "GET", undefined, current.signal);
      if (current.signal.aborted || ticket !== generation.current) return null;
      if (!user || typeof user.id !== "string" || !user.id ||
          typeof user.handle !== "string" || !Array.isArray(user.roles) ||
          user.roles.some(role => typeof role !== "string")) {
        throw new Error("Session QMAPS non confirmée");
      }
      setState({ loading: false, user, error: false });
      return user;
    } catch {
      if (current.signal.aborted || ticket !== generation.current) return null;
      setState({ loading: false, user: null, error: true });
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("qmaps:session-updated", onFocus);
    return () => {
      generation.current++;
      controller.current?.abort();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("qmaps:session-updated", onFocus);
    };
  }, [refresh]);

  return {
    user: state.loading ? null : state.user,
    loading: state.loading,
    error: state.error,
    refresh,
  };
}
