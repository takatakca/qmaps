import type { AuthChangeEvent, Session } from "@supabase/supabase-js";

type RecoveryProof = { status: "ready"; userId: string };
type RecoveryState = { status: "checking" | "invalid" } | RecoveryProof;

export function createClassicPasswordRecovery(expectedCallbackToken: string | null) {
  let callbackToken = expectedCallbackToken;
  let state: RecoveryState = { status: callbackToken ? "checking" : "invalid" };
  let token: string | null = null;
  let writeToken: string | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: RecoveryState) => {
    state = next;
    listeners.forEach(listener => listener());
  };
  const invalidate = () => {
    callbackToken = token = null;
    if (state.status !== "invalid") publish({ status: "invalid" });
  };

  return {
    snapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    observe: (event: AuthChangeEvent, session: Pick<Session, "access_token" | "user"> | null) => {
      if (event === "PASSWORD_RECOVERY" && callbackToken && session?.user.id && session.access_token === callbackToken) {
        token = callbackToken;
        callbackToken = null;
        publish({ status: "ready", userId: session.user.id });
      } else if (state.status === "ready") {
        if (event === "SIGNED_OUT" || session?.user.id !== state.userId || session.access_token !== token) {
          invalidate();
        }
      } else if (event === "INITIAL_SESSION" && state.status === "checking") {
        // For a recovered link the SDK queues PASSWORD_RECOVERY at initialization.
        // Give that event its turn before reporting a rejected link.
        setTimeout(() => { if (state.status === "checking") invalidate(); }, 0);
      }
    },
    isCurrent: (proof: RecoveryProof) => state === proof,
    beginWrite: (proof: RecoveryProof) => {
      if (state !== proof || !token || writeToken) return null;
      writeToken = token;
      return () => { writeToken = null; };
    },
    allowsAuthUserUpdate: (authorization: string | null) =>
      !writeToken || (token === writeToken && authorization === `Bearer ${writeToken}`),
    consume: (proof: RecoveryProof) => { if (state === proof) invalidate(); },
  };
}
