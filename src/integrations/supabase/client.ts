import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';
import { createClassicPasswordRecovery } from '@/lib/classicPasswordRecovery';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// Capture this page's credential before the SDK removes the fragment. An
// event broadcast by another tab cannot stand in for this page's callback.
const resetEntry = typeof window !== 'undefined' && /^\/reset-password\/?$/.test(window.location.pathname);
function incomingRecoveryToken() {
  if (!resetEntry) return null;
  const callback = new URLSearchParams(window.location.hash.slice(1));
  return callback.get('type') === 'recovery' ? callback.get('access_token') : null;
}
export const classicPasswordRecovery = createClassicPasswordRecovery(incomingRecoveryToken());

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
  ...(resetEntry ? { global: {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const endpoint = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? (input instanceof Request ? input.method : '');
      const authUser = new URL('auth/v1/user', SUPABASE_URL.replace(/\/+$/, '') + '/').href;
      // updateUser loads SDK storage again to choose the bearer. Refuse the
      // request if it would use a replacement session after a concurrent login.
      if (method.toUpperCase() === 'PUT' && endpoint.split('?')[0] === authUser) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        if (!classicPasswordRecovery.allowsAuthUserUpdate(headers.get('Authorization'))) {
          return Promise.reject(new Error('La session de récupération a changé.'));
        }
      }
      return fetch(input, init);
    },
  } } : {}),
});

if (resetEntry) {
  // Register before the lazy reset route can mount. Never await Auth here.
  supabase.auth.onAuthStateChange(classicPasswordRecovery.observe);
}
