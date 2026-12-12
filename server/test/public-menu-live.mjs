import assert from "node:assert/strict";

// Seed server/test/public-menu.sql once in the disposable PostgreSQL database.
// Run with mode "baseline" against old 6d1f27c, "unavailable" against new API
// before migration, or "ready" after migration. Same fixtures and tokens.
const [mode = "ready", ...extra] = process.argv.slice(2);
assert.ok(["baseline", "unavailable", "ready"].includes(mode) && extra.length === 0);
const origin = new URL(process.env.QMAPS_TEST_ORIGIN ?? "http://127.0.0.1:3102");
assert.ok(origin.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(origin.hostname) && origin.port &&
  !origin.username && !origin.password && origin.pathname === "/" && !origin.search && !origin.hash,
"Use an isolated loopback API with an explicit port");

const owner = process.env.QMAPS_TEST_MENU_OWNER_TOKEN;
const admin = process.env.QMAPS_TEST_MENU_ADMIN_TOKEN;
const blocker = process.env.QMAPS_TEST_MENU_BLOCKER_TOKEN;
assert.ok([owner, admin, blocker].every(token => /^[A-Za-z0-9_-]{43}$/.test(token ?? "")) &&
  new Set([owner, admin, blocker]).size === 3, "Three disposable menu session tokens are required");
const fixture = n => `f3590000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const listing = n => `places/${n === "demo" ? "a9bf0001-0000-4000-8000-000000000003" : fixture(n)}`;
const menu = n => listing(n) + "/menu";

async function get(path, { token, native = false, status = 200 } = {}) {
  const endpoint = new URL((native ? "/v1/" : "/v1/browser/") + path, origin);
  const response = await fetch(endpoint, {
    method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: token ? (native ? { Authorization: `Bearer ${token}` } : { Cookie: `__Host-qmaps_session=${token}` }) : {},
  });
  assert.equal(response.status, status, `GET ${endpoint.pathname}: unexpected status`);
  assert.equal(response.headers.get("content-type")?.split(";")[0], "application/json");
  assert.ok(response.headers.get("cache-control")?.split(",").some(directive => directive.trim() === "no-store"),
    `GET ${endpoint.pathname}: responses depend on viewer visibility and must not be cached`);
  if (mode !== "baseline" && path.endsWith("/menu")) assert.equal(response.headers.get("cache-control"), "private, no-store");
  return response.json();
}

const expected = {
  placeId: fixture(1),
  items: [
    { id: fixture(101), name: "Assiette de recette", description: "Servie avec légumes.", category: "Repas",
      price_cents: 1234, currency: "USD" },
    { id: fixture(102), name: "Eau de recette", description: null, category: "Repas", price_cents: 0, currency: "CAD" },
    { id: fixture(103), name: "Plat sans prix", description: null, category: null, price_cents: null, currency: null },
    { id: fixture(105), name: "Plat à prix non confirmé", description: null, category: null, price_cents: null, currency: null },
  ],
};
const hasCapability = response => Object.hasOwn(response, "menu_available");

if (mode !== "ready") {
  const place = await get(listing(1));
  assert.equal(place.id, fixture(1));
  assert.equal(hasCapability(place), false, "Older API/schema must not advertise the menu capability");
  await get(menu(1), { status: 404 });
  await get(menu(1), { native: true, status: 404 });
  console.log(`Public menu ${mode}: existing detail remains readable, no false capability and no menu route.`);
} else {
  for (const options of [{}, { token: owner }, { token: admin }, { native: true }, { token: owner, native: true }]) {
    const place = await get(listing(1), options);
    assert.equal(place.id, fixture(1));
    assert.equal(place.menu_available, true);
    assert.deepEqual(await get(menu(1), options), expected,
      "The exact bounded public projection is identical for a guest, owner, admin, and native clients");
  }

  const seasonal = await get(listing(2));
  assert.equal(seasonal.menu_available, true);
  assert.deepEqual(await get(menu(2)), { placeId: fixture(2), items: [
    { id: fixture(106), name: "Menu de l’autre fiche", description: "Disponible en saison.",
      category: "Menu", price_cents: 401, currency: "CAD" },
  ] }, "A public seasonal storefront still has its own exact menu");

  const empty = await get(listing(4));
  assert.equal(hasCapability(empty), false);
  assert.deepEqual(await get(menu(4)), { placeId: fixture(4), items: [] });
  assert.equal(hasCapability(await get(listing("demo"))), false);
  await get(menu("demo"), { status: 404 });
  await get(menu(3), { status: 404 });
  await get(menu(3), { token: owner, status: 404 });
  await get(menu(3), { token: admin, status: 404 });
  await get(listing(1), { token: blocker, status: 404 });
  await get(menu(1), { token: blocker, status: 404 });
  await get(menu(1), { token: blocker, native: true, status: 404 });
  await get(menu(1), { token: "z".repeat(43), status: 401 });
  await get(menu(999), { status: 404 });

  assert.equal((await get(listing(5))).menu_available, true);
  const large = await get(menu(5));
  assert.deepEqual(Object.keys(large).sort(), ["items", "placeId"]);
  assert.equal(large.placeId, fixture(5));
  assert.deepEqual(large.items.map(item => item.id), Array.from({ length: 60 }, (_, i) => fixture(299 - i)));
  assert.deepEqual(await get(menu(5)), large, "Bounded menu order is stable across repeated reads");
  console.log("Public menu: exact read for all roles, only available items, preserved currency/zero/unpriced, no media, visibility isolation, bounded canonical order.");
}
