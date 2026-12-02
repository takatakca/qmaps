import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { verifyAuthenticatedRouting } from "../../scripts/verify-authenticated-routing.mjs";
import { verifyDisposableRoutingStack } from "./disposable-routing-stack.mjs";
import { verifyDirectoryPreferencesVisibility } from "./directory-preferences-visibility-live.mjs";
import { verifyLegacyProfileDescription } from "./legacy-profile-description-live.mjs";

const [apiContainer, dbContainer, ...extra] = process.argv.slice(2);
assert.ok(!extra.length, "Deux conteneurs de recette Docker sont requis.");
const { localApi, docker } = verifyDisposableRoutingStack(apiContainer, dbContainer);

async function setup(path, { method = "GET", token, body, status = 200 } = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(localApi + path, {
    method, headers, body: body && JSON.stringify(body),
    redirect: "error", signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, status, method + " " + path);
  return status === 204 ? null : response.json();
}

const roles = ["CLIENT", "OBSERVER", "MERCHANT", "ADMIN"];
const fixture = {};
const created = {};
const suffix = randomBytes(8).toString("hex");
try {
  for (const role of roles) {
    const handle = "qa-" + role.toLowerCase() + "-" + suffix;
    const password = randomBytes(24).toString("base64url");
    created[role] = await setup("/v1/accounts/register", {
      method: "POST", body: { handle, password }, status: 201,
    });
    fixture[`QMAPS_QA_${role}_HANDLE`] = handle;
    fixture[`QMAPS_QA_${role}_PASSWORD`] = password;
  }
  const token = created.MERCHANT.token;
  const { version } = await setup("/v1/me/publication-terms", { token });
  const terms = await setup("/v1/me/publication-terms", { method: "PUT", token, body: { version } });
  assert.equal(terms.accepted, true);
  const place = await setup("/v1/places", {
    method: "POST", token, status: 201,
    body: { name: "Fiche QMAPS de recette", city: "Montréal", address: "Adresse de recette" },
  });
  fixture.QMAPS_QA_PLACE_ID = place.id;
  // The restore drill finds the preference fixture by its fixed name. Use a
  // separate listing for the profile test, which deliberately renames it.
  const legacyPlace = await setup("/v1/places", {
    method: "POST", token, status: 201,
    body: { name: "Fiche héritée de recette", city: "Montréal", address: "Adresse héritée de recette" },
  });
  await verifyLegacyProfileDescription({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    seedDescription: description => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`, "-v", `value=${description ?? ""}`,
      "-v", `has_value=${description !== null}`, "-f", "-",
    ], `UPDATE public.businesses SET description=CASE WHEN :'has_value'::boolean THEN :'value' ELSE NULL END
        WHERE id=:'fixture_id'::uuid;`),
  });
  assert.match(created.ADMIN.user_id, /^[0-9a-f-]{36}$/i);
  docker([
    "exec", dbContainer, "psql", "-X", "-U", "postgres", "-d", "qmaps",
    "-v", "owner_id=" + created.ADMIN.user_id, "-f", "/opt/qmaps/server/db/grant-owner.sql",
  ]);
} finally {
  await Promise.all(Object.values(created).map(({ token }) =>
    setup("/v1/accounts/logout", { method: "POST", token, status: 204 })));
}

const browserPath = "/api/v1/browser/";
const origins = new Set(["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"]);
let closed = 0;
async function localTransport(address, options) {
  const url = new URL(address);
  assert.ok(origins.has(url.origin) && url.pathname.startsWith(browserPath),
    "Origine ou chemin de recette inattendu.");
  const path = url.pathname.slice(4);
  const response = await fetch(localApi + path + url.search, { ...options, redirect: "error" });
  if (path === "/v1/browser/accounts/logout" && response.status === 204) {
    const revoked = await fetch(localApi + "/v1/browser/me", {
      headers: { Cookie: options.headers.Cookie }, redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(revoked.status, 401, "La session fermée doit être révoquée.");
    closed += 1;
  }
  return response;
}
const log = line => console.log("[recette locale]", line);
await verifyAuthenticatedRouting(fixture, localTransport, log);
assert.equal(closed, roles.length * origins.size, "Toutes les sessions de recette doivent être révoquées.");
console.log("Recette locale navigateur : quatre rôles, préférences isolées et douze sessions révoquées.");

const previouslyClosed = closed;
await verifyAuthenticatedRouting(fixture, (address, options) => {
  const path = new URL(address).pathname;
  assert.ok(options.method === "GET" || (options.method === "POST" &&
    [browserPath + "accounts/login", browserPath + "accounts/logout"].includes(path)),
  "La vérification des deux clients doit rester en lecture seule hors ouverture et fermeture de session.");
  return localTransport(address, options);
}, log, "client");
assert.equal(closed - previouslyClosed, 2 * origins.size, "Les six sessions du parcours client doivent être révoquées.");
console.log("Read-only browser QA: two customers, scoped reads and six revoked sessions without fixture writes.");

await verifyDirectoryPreferencesVisibility(localApi, ({ viewer, observer, prefix }, sql) => docker([
  "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
  "-v", "ON_ERROR_STOP=1", "-v", "viewer=" + viewer, "-v", "observer=" + observer,
  "-v", "prefix=" + prefix, "-f", "-",
], sql));
