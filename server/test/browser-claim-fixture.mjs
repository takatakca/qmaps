import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { fstatSync } from "node:fs";
import { verifyDisposableRoutingStack } from "./disposable-routing-stack.mjs";

// Pipe the synthetic credentials directly to the browser test, never log them.
const [apiContainer, dbContainer, mode, ...extra] = process.argv.slice(2);
assert.ok(!extra.length && (mode === undefined || mode === "--approval-receipt-lost"),
  "Deux conteneurs de recette Docker et un mode reconnu sont requis.");
assert.ok(fstatSync(1).isFIFO(), "Relier cette recette au navigateur par un pipe local.");
const { localApi, docker } = verifyDisposableRoutingStack(apiContainer, dbContainer);

async function request(path, { method = "GET", token, body, status = 200 } = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(localApi + path, {
    method, headers, body: body && JSON.stringify(body),
    redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, status, "Réponse inattendue pour une opération de préparation de recette.");
  return status === 204 || status === 403 ? null : response.json();
}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const suffix = randomBytes(6).toString("hex");
const losesApprovalReceipt = mode === "--approval-receipt-lost";
// The restore drill identifies the nominal publication by its fixture name.
// The second scenario proves a different journey and must remain distinct.
const place = { id: randomUUID(), name: (losesApprovalReceipt ? "Commerce QMAPS de reprise " : "Commerce QMAPS de recette ") + suffix };
const fixture = { apiOrigin: localApi, place, losesApprovalReceipt };
const sessions = new Map();

try {
  for (const role of ["applicant", "admin"]) {
    const credentials = { handle: "qa-" + role + "-" + suffix, password: randomBytes(24).toString("base64url") };
    const session = await request("/v1/accounts/register", {
      method: "POST", body: credentials, status: 201,
    });
    assert.ok(/^[A-Za-z0-9_-]{43}$/.test(session?.token ?? ""), "Session de recette invalide.");
    sessions.set(role, session);
    assert.ok(uuid.test(session.user_id ?? ""), "Compte de recette invalide.");
    fixture[role] = credentials;
  }

  const admin = sessions.get("admin");
  const applicant = sessions.get("applicant");
  docker([
    "exec", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
    "-v", "owner_id=" + admin.user_id, "-f", "/opt/qmaps/server/db/grant-owner.sql",
  ]);
  docker([
    "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
    "-v", "ON_ERROR_STOP=1", "-v", "fixture_id=" + place.id, "-v", "fixture_name=" + place.name,
    "-v", "seed_guest_services=" + String(losesApprovalReceipt), "-f", "-",
  ], `
    INSERT INTO public.businesses (id, name, address, city, is_active, is_claimed, owner_user_id)
    VALUES (:'fixture_id'::uuid, :'fixture_name', '1 rue Fictive', 'Montréal', true, false, null);
    -- Preserve an existing category through approval and the backup drill.
    INSERT INTO public.business_categories (business_id, category_id)
    SELECT :'fixture_id'::uuid, id FROM public.categories WHERE is_active ORDER BY id LIMIT 1;
    INSERT INTO public.guest_services (business_id, reservations, waitlist)
    SELECT :'fixture_id'::uuid, true, false WHERE :'seed_guest_services'::boolean;
  `);

  const placePath = "/v1/places/" + place.id;
  const listing = await request(placePath);
  assert.ok(listing?.id === place.id && listing.name === place.name && listing.claimable === true,
    "La fiche de recette doit être publique et revendicable.");
  if (losesApprovalReceipt) assert.deepEqual(await request(placePath + "/guest-settings"),
    { reservations: true, waitlist: false }, "La file de recette doit être fermée sans modifier les réservations.");
  assert.deepEqual(await request(placePath + "/claim?account=" + applicant.user_id, { token: applicant.token }),
    { status: "none" });
  await request("/v1/console/claims", { token: applicant.token, status: 403 });
  assert.ok(Array.isArray(await request("/v1/console/claims", { token: admin.token })),
    "La console de recette doit être accessible à l’administrateur.");
} finally {
  await Promise.all(Array.from(sessions.values(), ({ token }) =>
    request("/v1/accounts/logout", { method: "POST", token, status: 204 })));
}

process.stdout.write(JSON.stringify(fixture) + "\n");
