import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

/** Exercise the exact browser route on a disposable API with a fixture-only SQL loader. */
export async function verifyDirectoryPreferencesVisibility(api, loadFixture) {
  const origin = new URL(api);
  assert.ok(origin.protocol === "http:" && origin.hostname === "127.0.0.1" &&
    origin.origin === api && origin.port, "Use an isolated loopback QMAPS API.");

  const base = "/v1/browser";
  const preferences = "/me/directory-preferences";
  const prefix = "a" + randomBytes(4).toString("hex").slice(1) + "-0000-4000-8000-";
  const sourceRef = Number.parseInt(prefix.slice(0, 8), 16).toString();
  const place = number => prefix + String(number).padStart(12, "0");
  const opened = new Set();

  async function send(path, status, { cookie, method = "GET", body } = {}) {
    const headers = { Accept: "application/json" };
    if (cookie) headers.Cookie = cookie;
    if (method !== "GET") headers.Origin = "https://qmaps.ca";
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(api + base + path, {
      method, headers, body: body && JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status, method + " " + path);
    return response;
  }

  async function login(action, credentials) {
    const response = await send("/accounts/" + action, action === "register" ? 201 : 200, {
      method: "POST", body: credentials,
    });
    const cookie = /^(__Host-qmaps_session=[A-Za-z0-9_-]{43})(?:;|$)/.exec(response.headers.get("set-cookie") ?? "")?.[1];
    assert.ok(cookie, "Browser session was issued.");
    opened.add(cookie);
    const { id } = await (await send("/me", 200, { cookie })).json();
    assert.match(id, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
    return { cookie, id };
  }

  async function logout(cookie) {
    await send("/accounts/logout", 204, { method: "POST", cookie });
    opened.delete(cookie);
    await send(preferences, 401, { cookie });
  }

  const read = async (viewer, account = viewer.id, status = 200) => {
    const response = await send(preferences + "?account=" + account, status, { cookie: viewer.cookie });
    assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
    return response.json();
  };

  try {
    await send(preferences, 401);
    const credentials = () => ({ handle: "qa-history-" + randomBytes(5).toString("hex"),
      password: randomBytes(24).toString("base64url") });
    const firstLogin = credentials();
    const viewer = await login("register", firstLogin);
    const observer = await login("register", credentials());

    // Rows 1–25 were consulted more recently, but 1–13 since withdrew, and
    // the observer's rows 14–25 become hidden only to the main viewer.
    await loadFixture({ viewer: viewer.id, observer: observer.id, prefix }, `
      BEGIN;
      INSERT INTO public.businesses (id,name,city,address,is_active,is_claimed,owner_user_id)
      SELECT (:'prefix' || lpad(n::text,12,'0'))::uuid, 'Historique fictif ' || n,
             'QMAPS QA History Visibility', 'Rue fictive', n > 13, n BETWEEN 14 AND 25,
             CASE WHEN n BETWEEN 14 AND 25 THEN :'observer'::uuid END
      FROM generate_series(1,56) AS n;
      INSERT INTO public.business_categories (business_id,category_id)
      SELECT (:'prefix' || '000000000026')::uuid, c.id FROM public.categories c
      WHERE c.slug='restaurants' AND c.is_active;
      -- A verified restaurant without a merchant assignment also appears in history.
      UPDATE public.businesses SET city='Montréal', country='CA',
        attributes = '{"qmaps_directory_import":{"source":"mtl_food","external_id":"${sourceRef}","licence":"CC-BY-4.0"}}'::jsonb
      WHERE id=(:'prefix' || '000000000027')::uuid;
      INSERT INTO qmaps_ops.verified_restaurant_category_batches (batch_id,input_sha,input_count,applied_count)
      VALUES ('qa-history-' || :'prefix', repeat('0',64), 1, 1);
      INSERT INTO public.qmaps_verified_restaurant_categories
        (business_id,category_id,source_ref,reviewed_name_sha256,batch_id)
      SELECT b.id,c.id,'${sourceRef}',encode(sha256(convert_to(b.name,'UTF8')),'hex'),'qa-history-' || :'prefix'
      FROM public.businesses b CROSS JOIN public.categories c
      WHERE b.id=(:'prefix' || '000000000027')::uuid AND c.slug='restaurants' AND c.is_active;
      INSERT INTO public.qmaps_directory_preferences (user_id,business_id,viewed_at,dismissed)
      SELECT :'viewer'::uuid, (:'prefix' || lpad(n::text,12,'0'))::uuid,
             CASE WHEN n = 26 THEN now() + INTERVAL '1 hour'
                  WHEN n = 27 THEN now() + INTERVAL '30 minutes'
                  WHEN n < 56 THEN TIMESTAMPTZ '2026-06-01 00:00:00+00' - (n / 2) * INTERVAL '1 second' END,
             n = 55
      FROM generate_series(1,56) AS n;
      INSERT INTO public.qmaps_directory_preferences (user_id,business_id,viewed_at,dismissed)
      VALUES (:'observer'::uuid, (:'prefix' || '000000000014')::uuid, '2026-06-01 00:00:01+00', false),
             (:'observer'::uuid, (:'prefix' || '000000000054')::uuid, '2026-06-01 00:00:00+00', false);
      COMMIT;`);

    await send("/directory/" + place(1), 404, { cookie: observer.cookie });
    await send("/directory/" + place(14), 200, { cookie: viewer.cookie });
    await send("/places/" + place(14) + "/block-publisher", 204, { method: "PUT", cookie: viewer.cookie });
    await send("/directory/" + place(14), 404, { cookie: viewer.cookie });
    await send("/directory/" + place(14), 200, { cookie: observer.cookie });

    // The same detail has different visibility for these two accounts.
    const detail = "/directory/" + place(14) + "?account=";
    await send(detail + viewer.id, 409, { cookie: observer.cookie });
    await send(detail + observer.id, 409, { cookie: viewer.cookie });
    await send(detail + observer.id + "&account=" + observer.id, 400, { cookie: observer.cookie });
    await send(detail + viewer.id, 404, { cookie: viewer.cookie });
    await send(detail + observer.id, 200, { cookie: observer.cookie });
    await send(detail + observer.id, 409);
    await send(detail, 200);

    const rows = await read(viewer);
    const visibleVisits = Array.from({ length: 25 }, (_, i) => place(i + 26));
    assert.deepEqual(rows.filter(row => !row.dismissed).map(row => row.id), visibleVisits,
      "Only visible visits consume the quota, ordered newest first with stable ID ties.");
    assert.deepEqual(Object.keys(rows[0]).sort(), ["category_ids", "city", "dismissed", "id"]);
    assert.ok(rows[0].category_ids.length > 0, "Category projection is unchanged.");
    assert.deepEqual(rows[1].category_ids, rows[0].category_ids,
      "The verified restaurant and the directly assigned one share the same category.");
    assert.deepEqual(rows.slice(25), [{ id: place(55), city: null, dismissed: true, category_ids: [] }],
      "Dismissal output is unchanged and separate from the visit quota.");
    const observerBefore = await read(observer);
    assert.deepEqual(observerBefore.map(row => row.id), [place(14), place(54)]);
    await read(observer, viewer.id, 409);

    // A later-started transaction has already recorded a newer timestamp
    // for this listing. The older write may commit afterwards.
    await send(preferences + "/" + place(26), 204, { cookie: viewer.cookie, method: "PUT",
      body: { accountId: viewer.id, action: "view" } });
    const [mostRecent, next] = await read(viewer);
    assert.deepEqual([mostRecent.id, next.id], [place(26), place(27)],
      "A consultation with an older transaction timestamp must not lower the latest stored visit.");

    const listing = await (await send("/places/" + place(56).toUpperCase(), 200, { cookie: viewer.cookie })).json();
    assert.equal(listing.id, place(56), "A direct link with uppercase UUID returns the canonical ID.");
    const mark = action => send(preferences + "/" + listing.id, 204, { cookie: viewer.cookie, method: "PUT",
      body: { accountId: viewer.id, action } });
    await mark("view");
    assert.ok((await read(viewer)).some(row => row.id === listing.id && !row.dismissed));
    const change = (id, status, action = "dismiss", accountId = viewer.id) =>
      send(preferences + "/" + id, status, { cookie: viewer.cookie, method: "PUT", body: { accountId, action } });
    const fixture = { viewer: viewer.id, observer: observer.id, prefix };
    const beforeDismissal = await read(viewer);
    const table = "public.qmaps_directory_preferences";
    async function unavailableWrites() {
      for (const action of ["view", "dismiss"]) {
        const response = await change(listing.id, 503, action);
        assert.deepEqual(await response.json(), {
          code: "directory_preference_not_attempted", error: "Enregistrement indisponible. Réessayez dans quelques instants.",
        });
      }
    }

    // A restored CHECK can reject a valid write while leaving history readable.
    await loadFixture(fixture, "ALTER TABLE " + table + " ADD CONSTRAINT qa_block_history CHECK (false) NOT VALID;");
    try {
      await change(listing.id, 400, "invalid");
      for (const action of ["view", "dismiss"]) {
        const response = await change(listing.id, 503, action);
        assert.deepEqual(await response.json(), {
          code: "directory_preference_rolled_back", error: "Enregistrement indisponible. Réessayez dans quelques instants.",
        });
        assert.deepEqual(await read(viewer), beforeDismissal);
        assert.deepEqual(await read(observer), observerBefore);
      }
    } finally {
      await loadFixture(fixture, "ALTER TABLE " + table + " DROP CONSTRAINT qa_block_history;");
    }

    // Only the isolated CI database may change its keys. Existing history
    // must remain readable even if PostgreSQL cannot infer an ON CONFLICT key.
    async function health(status) {
      await send("/health", status);
      const response = await fetch(api + "/v1/health", { redirect: "error", signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, status);
    }
    const dropKey = "ALTER TABLE " + table + " DROP CONSTRAINT qmaps_directory_preferences_pkey;";
    const restoreKey = "ALTER TABLE " + table + " ADD PRIMARY KEY (user_id, business_id);";
    await health(200);
    await loadFixture(fixture, dropKey);
    try {
      for (const replacement of [
        "",
        "CREATE UNIQUE INDEX qa_partial_key ON " + table + " (user_id, business_id) WHERE NOT dismissed;",
        "ALTER TABLE " + table + " ADD CONSTRAINT qa_deferred UNIQUE (user_id, business_id) DEFERRABLE;",
      ]) {
        if (replacement) await loadFixture(fixture, replacement);
        await unavailableWrites();
        await health(503);
        assert.deepEqual(await read(viewer), beforeDismissal);
        assert.deepEqual(await read(observer), observerBefore);
      }
      await loadFixture(fixture, "ALTER TABLE " + table + " DROP CONSTRAINT qa_deferred;" +
        "CREATE UNIQUE INDEX qa_reverse_key ON " + table + " (business_id, user_id) INCLUDE (dismissed);");
      await health(200);
      await change(listing.id, 204, "view");
    } finally {
      await loadFixture(fixture, "ALTER TABLE " + table + " DROP CONSTRAINT IF EXISTS qa_deferred;" +
        "DROP INDEX IF EXISTS public.qa_partial_key, public.qa_reverse_key;" + restoreKey);
    }
    await health(200);
    assert.deepEqual(await read(viewer), beforeDismissal);

    for (const privilege of ["INSERT", "UPDATE", "SELECT"]) {
      await loadFixture(fixture, "REVOKE " + privilege + " ON " + table + " FROM authenticated;");
      try {
        await send(preferences, 401);
        await read(viewer, observer.id, 409);
        await change(listing.id, 409, "dismiss", observer.id);
        await change(listing.id, 400, "invalid");
        if (privilege === "SELECT") await read(viewer, viewer.id, 503);
        else assert.deepEqual(await read(viewer), beforeDismissal);
        await unavailableWrites();
      } finally {
        await loadFixture(fixture, "GRANT " + privilege + " ON " + table + " TO authenticated;");
      }
      assert.deepEqual(await read(viewer), beforeDismissal);
    }

    // The category projection belongs to the history read only. A dismissal and
    // a later visit to the same visible listing still work during that outage.
    for (const permission of [
      "SELECT ON public.qmaps_effective_directory_categories",
      "EXECUTE ON FUNCTION public.qmaps_show_verified_restaurant_category(uuid,text,text)",
    ]) {
      await loadFixture(fixture, "REVOKE " + permission + " FROM authenticated;");
      try {
        assert.deepEqual(await read(viewer, viewer.id, 503), { error: "Lecture de l’historique temporairement indisponible." });
        for (const path of ["/places/", "/directory/"]) {
          await send(path + listing.id + "?account=" + viewer.id, 409, { cookie: observer.cookie });
          await send(path + listing.id, 503, { cookie: viewer.cookie });
          await send(path + listing.id, 200);
        }
        await mark("dismiss");
        await mark("view");
        await change(place(1), 404);
        await change(place(14), 404, "view");
      } finally {
        await loadFixture(fixture, "GRANT " + permission + " TO authenticated;");
      }
      await send("/places/" + listing.id, 200, { cookie: viewer.cookie });
      await send("/directory/" + listing.id, 200, { cookie: viewer.cookie });
      assert.deepEqual(await read(viewer), [...rows, { id: listing.id, city: null, dismissed: true, category_ids: [] }]);
      assert.deepEqual(await read(observer), observerBefore);
    }
    console.log("Directory preference outages preserve account, visibility, dismissal and retry semantics.");

    await logout(viewer.cookie);
    const renewed = await login("login", firstLogin);
    assert.equal(renewed.id, viewer.id);
    assert.ok(renewed.cookie !== viewer.cookie, "Reconnect must issue a new session.");
    assert.deepEqual(await read(renewed), [...rows, { id: listing.id, city: null, dismissed: true, category_ids: [] }]);
    assert.deepEqual(await read(observer), observerBefore);
  } finally {
    await Promise.all([...opened].map(logout));
  }
  console.log("25 visible consultations preserve monotonic recency across older writes, reconnect and isolated observer.");
  console.log("A direct link with uppercase UUID records the canonical consultation and keeps its dismissal after reconnect.");
}
