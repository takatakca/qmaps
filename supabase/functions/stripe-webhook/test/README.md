# Local Stripe webhook receipt check

This fixture runs the deployed webhook handler with its pinned Stripe SDK. It
signs a synthetic Checkout event, changes one byte, prepends a UTF-8 BOM, and
substitutes an invalid UTF-8 sequence to check rejection before storage. A valid
delivery and replay must leave exactly one receipt. It uses no project,
account, or real credentials. The subscription
response and receipt store are local doubles, so this is not a Stripe Sandbox
delivery.

From the repository root, prepare the public runtime-module cache separately
if it is missing. A typecheck by itself may leave the runtime bundle uncached.

```sh
deno cache --no-config --no-check --no-lock --no-npm --node-modules-dir=none \
  --import-map=supabase/functions/stripe-webhook/test/import-map.json \
  supabase/functions/stripe-webhook/index.ts
```

Run the check with that same cache. It refuses network, environment, and
subprocess permissions. The import map substitutes only the receipt store.

```sh
deno test --no-config --no-check --no-lock --no-npm --node-modules-dir=none \
  --cached-only --deny-net --deny-env --deny-run --no-prompt \
  --import-map=supabase/functions/stripe-webhook/test/import-map.json \
  supabase/functions/stripe-webhook/test/signed-receipt.test.ts
```
