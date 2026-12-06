// Thin Edge entry: shared billing rules, Supabase identity/persistence adapter.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import Stripe from "https://esm.sh/stripe@16.12.0?target=deno";
import { createStripeBillingHandlers } from "../_shared/stripe-billing-core.mjs";
import { createSupabaseStripeBillingDependencies } from "../_shared/stripe-billing-supabase.mjs";

const getEnv = (name: string) => Deno.env.get(name);
const handlers = createStripeBillingHandlers({
  getEnv,
  createStripe: (key: string, options: ConstructorParameters<typeof Stripe>[1]) => new Stripe(key, options),
  ...createSupabaseStripeBillingDependencies({ getEnv, createClient }),
});
Deno.serve(handlers.checkout);
