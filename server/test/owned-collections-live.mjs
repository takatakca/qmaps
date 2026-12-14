import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Parcours « collections » (listes nommées) porté vers l'API indépendante :
// création avec reçu, résumé propriétaire, noms, contenu, ajout/retrait d'items,
// liste publique (anon et autre compte), et contrôle d'accès RLS (privé 404
// pour un tiers ou un invité). Aucune dépendance Supabase.
export async function verifyOwnedCollections({ localApi, owner, observer, itemA, itemB }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  async function request(endpoint, { token, method = "GET", data, status = 200 } = {}) {
    const response = await fetch(new URL("/v1/browser/" + endpoint, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        Origin: "https://qmaps.ca",
        ...(token && { Cookie: `__Host-qmaps_session=${token}` }),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} ${endpoint} (${JSON.stringify(data) ?? "sans corps"})`);
    return response.status === 204 ? null : response.json();
  }
  const ownerAt = (path) => `${path}?account=${owner.user_id}`;
  const asOwner = { token: owner.token };

  // Création privée avec reçu exact, puis relecture du reçu par identifiant.
  const privId = randomUUID();
  const priv = await request(ownerAt("me/collections"), {
    ...asOwner, method: "POST", data: { id: privId, name: "Cafés du quartier", isPublic: false },
  });
  assert.deepEqual(priv, { id: privId, user_id: owner.user_id, name: "Cafés du quartier", is_public: false });
  assert.deepEqual(await request("me/collections/" + privId, asOwner), priv);

  // Résumé propriétaire : la collection privée apparaît, vide; favoris à zéro.
  const summary0 = await request("me/collections", asOwner);
  assert.equal(summary0.bookmarkCount, 0);
  const card0 = summary0.own.find((c) => c.id === privId);
  assert.ok(card0 && card0.items_count === 0 && card0.is_public === false, "collection privée vide dans le résumé");
  const names = await request("me/collection-names", asOwner);
  assert.ok(names.some((c) => c.id === privId && c.name === "Cafés du quartier"), "nom listé pour le sélecteur");

  // Ajout d'un commerce, contenu reflété, compteur à 1, ajout idempotent.
  await request(ownerAt("me/collections/" + privId + "/items"), { ...asOwner, method: "POST", data: { businessId: itemA.id }, status: 204 });
  const items1 = await request("collections/" + privId + "/items", asOwner);
  assert.equal(items1.length, 1);
  assert.equal(items1[0].business_id, itemA.id);
  assert.ok(typeof items1[0].name === "string" && items1[0].name.length, "nom du commerce visible");
  await request(ownerAt("me/collections/" + privId + "/items"), { ...asOwner, method: "POST", data: { businessId: itemA.id }, status: 204 });
  assert.equal((await request("collections/" + privId + "/items", asOwner)).length, 1, "ajout idempotent");
  assert.equal((await request("me/collections", asOwner)).own.find((c) => c.id === privId).items_count, 1);

  // Collection publique, visible à un visiteur anonyme et à un autre compte,
  // mais absente de la liste publique de son propre propriétaire.
  const pubId = randomUUID();
  await request(ownerAt("me/collections"), { ...asOwner, method: "POST", data: { id: pubId, name: "Terrasses publiques", isPublic: true } });
  const anonList = await request("collections");
  assert.ok(anonList.some((c) => c.id === pubId), "collection publique visible à l'anonyme");
  assert.ok(!anonList.some((c) => c.id === privId), "collection privée jamais listée");
  assert.ok((await request("collections", { token: observer.token })).some((c) => c.id === pubId), "publique visible à un autre compte");
  assert.ok(!(await request("collections", asOwner)).some((c) => c.id === pubId), "le propriétaire ne voit pas sa publique dans l'onglet public");

  // Méta : la publique est lisible par tous; la privée est un 404 pour un tiers
  // ou un invité, et reste lisible par son propriétaire.
  const meta = await request("collections/" + pubId);
  assert.deepEqual(meta, { id: pubId, name: "Terrasses publiques", user_id: owner.user_id, is_public: true });
  await request("collections/" + privId, { status: 404 });
  await request("collections/" + privId, { token: observer.token, status: 404 });
  assert.equal((await request("collections/" + privId, asOwner)).id, privId);

  // Un tiers ne peut ni ajouter ni retirer dans la collection d'autrui (404).
  await request("me/collections/" + privId + "/items", { token: observer.token, method: "POST", data: { businessId: itemB.id }, status: 404 });
  await request("me/collections/" + privId + "/items/" + itemA.id, { token: observer.token, method: "DELETE", status: 404 });

  // Invité : lecture et écriture du résumé refusées (401).
  await request("me/collections", { status: 401 });
  await request("me/collections", { method: "POST", data: { id: randomUUID(), name: "x", isPublic: false }, status: 401 });

  // Nom en double (contrainte unique par compte) : 409 sans nouvelle identité.
  await request("me/collections", { ...asOwner, method: "POST", data: { id: randomUUID(), name: "Cafés du quartier", isPublic: false }, status: 409 });

  // Garde de session : mauvais contexte de compte refusé (409).
  await request(`me/collections?account=${observer.user_id}`, { ...asOwner, method: "POST", data: { id: randomUUID(), name: "Autre", isPublic: false }, status: 409 });

  // Retrait de l'item : 204 puis contenu vide.
  await request(ownerAt("me/collections/" + privId + "/items/" + itemA.id), { ...asOwner, method: "DELETE", status: 204 });
  assert.equal((await request("collections/" + privId + "/items", asOwner)).length, 0);

  // Entrées invalides : identifiant non-UUID, nom vide, commerce invalide.
  await request("me/collections", { ...asOwner, method: "POST", data: { id: "pas-un-uuid", name: "x", isPublic: false }, status: 400 });
  await request("me/collections", { ...asOwner, method: "POST", data: { id: randomUUID(), name: "   ", isPublic: false }, status: 400 });
  await request(ownerAt("me/collections/" + privId + "/items"), { ...asOwner, method: "POST", data: { businessId: "pas-un-uuid" }, status: 400 });
  // Commerce bien formé mais inexistant : 404 propre (violation de clé étrangère), jamais un 500.
  await request(ownerAt("me/collections/" + privId + "/items"), { ...asOwner, method: "POST", data: { businessId: randomUUID() }, status: 404 });

  console.log("Owner collections section: receipt create, owner summary, public listing, RLS access control and unknown-business guard verified.");
}
