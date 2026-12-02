import { createHash } from "node:crypto";
import { ApiError, transaction } from "./accounts.mjs";

export function creationRequestId(raw) {
  if (typeof raw !== "string" || raw.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw)) {
    throw new ApiError(400, "Référence de création invalide");
  }
  return raw.toLowerCase();
}

async function receipt(db, account, key) {
  const { rows } = await db.query(
    `SELECT place_id AS id,name,city,payload_hash FROM qmaps_private.place_creation_requests
       WHERE user_id=$1 AND request_id=$2`, [account, key],
  );
  return rows[0];
}

async function enterOwnerScope(db, account) {
  await db.query("SET LOCAL ROLE authenticated");
  await db.query("SELECT set_config('qmaps.user_id',$1,true)", [account]);
}

const publicReceipt = ({ id, name, city }, requestId) => ({ id, name, city, requestId });

async function ensureStillOwned(db, account, id) {
  const result = id && await db.query("SELECT 1 FROM public.businesses WHERE id=$1 AND owner_user_id=$2", [id, account]);
  if (!result?.rowCount) throw new ApiError(409, "Cette création n’est plus disponible");
}

export function readPlaceCreation(pool, account, key) {
  return transaction(pool, async db => {
    const prior = await receipt(db, account, key);
    if (!prior) throw new ApiError(404, "Création introuvable");
    await enterOwnerScope(db, account);
    await ensureStillOwned(db, account, prior.id);
    return publicReceipt(prior, key);
  }, { readOnly: true });
}

export function createPlaceWithReceipt(pool, account, key, fields) {
  const fingerprint = createHash("sha256").update(JSON.stringify(fields)).digest("hex");
  return transaction(pool, async db => {
    // Keep the same account lock as unkeyed listing creation so both modes
    // share one quota and concurrent keyed submissions see the first receipt.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [account]);
    const prior = await receipt(db, account, key);
    await enterOwnerScope(db, account);
    if (prior) {
      if (prior.payload_hash !== fingerprint)
        throw new ApiError(409, "Référence déjà utilisée pour une autre création");
      await ensureStillOwned(db, account, prior.id);
      return publicReceipt(prior, key);
    }
    const owned = await db.query("SELECT 1 FROM public.businesses WHERE owner_user_id=$1 LIMIT 10", [account]);
    if (owned.rowCount >= 10) throw new ApiError(429, "Limite de fiches atteinte");
    // Use the same RLS and column grants as the existing creation endpoint.
    const { rows: [place] } = await db.query(
      "INSERT INTO public.businesses(name,city,address,owner_user_id) VALUES($1,$2,$3,$4) RETURNING id,name,city",
      [...fields, account],
    );
    // Only the API gateway may access receipts, not ordinary app roles.
    await db.query("RESET ROLE");
    await db.query(
      `INSERT INTO qmaps_private.place_creation_requests(user_id,request_id,place_id,payload_hash,name,city)
        VALUES($1,$2,$3,$4,$5,$6)`, [account, key, place.id, fingerprint, place.name, place.city],
    );
    return publicReceipt(place, key);
  });
}
