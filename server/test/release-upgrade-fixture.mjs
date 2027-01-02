import { randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { verifyAuthenticatedRouting } from "../../scripts/verify-authenticated-routing.mjs";

const [phase, filename, ...extra] = process.argv.slice(2);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exact = (value, expression, length) => typeof value === "string" && value.length === length && expression.test(value);
const id = value => exact(value, uuid, 36);
const names = ["client", "observer", "reviewer"];
const preferences = "/me/directory-preferences";
const baselineHasClaims = process.env.QMAPS_UPGRADE_BASELINE_HAS_CLAIMS === "1";

class FixtureError extends Error {}
function requireCheck(condition, message) {
  if (!condition) throw new FixtureError(message);
}
const accountHandle = (role, seed) => `qa-upgrade-${role}-${seed}`;
const listingName = (index, seed) => `Commerce QMAPS de mise à niveau ${seed} ${index + 1}`;
const editedListingName = seed => `${listingName(0, seed)} — gestion confirmée`;
const city = "Laval";
const message = (result, label, expected) => requireCheck(result?.error === expected, `${label}: unexpected JSON error`);

function transport(origin) {
  return async function request(path, expected, label, { method = "GET", cookie, body } = {}) {
    const headers = { Accept: "application/json" };
    if (cookie) headers.Cookie = cookie;
    if (method !== "GET") headers.Origin = "https://qmaps.ca"; // Browser-origin check on the loopback API only.
    if (body) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetch(origin + "/v1/browser" + path, {
        method, headers, body: body && JSON.stringify(body),
        redirect: "error", signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new FixtureError(`${label}: loopback request failed`);
    }
    requireCheck(response.status === expected, `${label}: expected HTTP ${expected}, got ${response.status}`);
    if (expected === 204) return {};
    requireCheck(/^application\/json\b/i.test(response.headers.get("content-type") ?? ""), `${label}: expected JSON`);
    let data;
    try { data = await response.json(); } catch { throw new FixtureError(`${label}: invalid JSON`); }
    return { data, cookie: /^(__Host-qmaps_session=[A-Za-z0-9_-]{43})(?:;|$)/.exec(response.headers.get("set-cookie") ?? "")?.[1] };
  };
}

function validFixture(record) {
  return record?.version === 3 && [record.approval, record.original, record.replacement].every(id) &&
    new Set([record.approval, record.original, record.replacement]).size === 3 && exact(record.seed, /^[a-f0-9]{16}$/, 16) &&
    Array.isArray(record.listings) && record.listings.length === 3 && record.listings.every(id) &&
    new Set(record.listings).size === 3 && names.every(role => id(record.actors?.[role]?.id) &&
      exact(record.actors[role].password, /^[A-Za-z0-9_-]{32}$/, 32)) &&
    new Set(names.map(role => record.actors[role].id)).size === names.length;
}

const retryPlace = process.env.QMAPS_UPGRADE_RETRY_PLACE;
function checkSeparateHistory(history) {
  const rows = history?.items;
  requireCheck(Array.isArray(rows) && history.nextAfter === null, "Invalid separate claim history");
  if (!baselineHasClaims || phase === "baseline") {
    requireCheck(rows.length === 0, "Another account's claim leaked into empty history");
  } else {
    const status = phase === "candidate" ? "pending" : "rejected";
    requireCheck(rows.length === 1 && rows[0]?.placeId === retryPlace && rows[0].status === status,
      "Expected only this account's separate claim");
  }
}

async function checkSubmission(request, actor, place, requestId, expected, label) {
  const path = `/places/${place}/claim/receipt?account=${actor.id}&requestId=${requestId}`;
  const { data } = await request(path, 200, label, actor);
  requireCheck(isDeepStrictEqual(data, { ...expected, requestId }), label + ": wrong submission receipt");
}

// One listing, two submissions by the same applicant. Never replay the first
// submission to discover its outcome, even after switching API images.
async function checkWithdrawal(request, fixture, { client, observer, reviewer }) {
  requireCheck(id(retryPlace), "Missing isolated retry listing");
  const base = `/places/${retryPlace}/claim`;
  const own = `${base}?account=${client.id}`;
  const submit = async requestId => {
    const { data } = await request(own, 200, "Submit on previous API", {
      ...client, method: "POST", body: {
        requestId, contactName: "Demandeur de recette", email: "retrait@example.invalid",
        message: "Demande sur la fiche réservée à la recette de retrait.",
      },
    });
    requireCheck(isDeepStrictEqual(data, { status: "pending", requestId }), "Wrong previous API submission");
  };
  if (phase === "baseline") return submit(fixture.original);

  const claimId = process.env.QMAPS_UPGRADE_ORIGINAL_CLAIM;
  requireCheck(id(claimId), "Missing original claim on the retained volume");
  const withdrawal = `${base}/withdrawals/${claimId}?account=${client.id}`;
  const confirm = { method: "POST", body: { confirmed: true } };
  const current = async expected => {
    const { data } = await request(own, 200, "Current claim", client);
    requireCheck(isDeepStrictEqual(data, expected), "Wrong current claim on the retry listing");
  };
  const queue = async () => {
    const { data } = await request(`/console/claims?account=${reviewer.id}`, 200, "Separate claim queue", reviewer);
    requireCheck(Array.isArray(data), "Expected a claim queue");
    return data.filter(row => row.placeId === retryPlace);
  };
  await request(`/places/${retryPlace}/profile?account=${client.id}`, 404, "No ownership through withdrawal", client);
  if (phase === "candidate") {
    await checkSubmission(request, client, retryPlace, fixture.original, { status: "pending" }, "Pre-migration submission");
    await current({ status: "pending", claimId });
    // Ignore the response body to exercise recovery from a lost confirmation.
    await request(withdrawal, 200, "Withdraw once", { ...client, ...confirm });
    return;
  }
  if (phase === "rollback") {
    await current({ status: "rejected" });
    await request(withdrawal, 404, "No withdrawal route on previous API", client);
    await request(`${base}/receipt?account=${client.id}&requestId=${fixture.original}`, 404,
      "No submission receipt route on previous API", client);
    requireCheck((await queue()).length === 0, "Withdrawn claim reappeared in the queue");
    for (const action of ["approve", "reject"]) {
      await request(`/console/claims/${claimId}/${action}?account=${reviewer.id}`, 409,
        "Late decision on withdrawn claim", { ...reviewer, ...confirm });
    }
    const { data: decision } = await request(`/console/claims/${claimId}?account=${reviewer.id}`, 200,
      "Previous API withdrawal attribution", reviewer);
    requireCheck(isDeepStrictEqual(decision, {
      id: claimId, status: "rejected", decidedByViewer: false, attributionConfirmed: false,
    }), "The previous API attributed a withdrawal to the reviewer");
    return submit(fixture.replacement);
  }

  await checkSubmission(request, client, retryPlace, fixture.original,
    { status: "rejected", reason: "withdrawn" }, "Withdrawn submission after recovery");
  const { data } = await request(withdrawal, 200, "Recovered withdrawal", client);
  requireCheck(isDeepStrictEqual(data, { account: client.id, placeId: retryPlace, claimId, status: "withdrawn" }),
    "Lost withdrawal receipt after recovery");
  await request(`${base}/withdrawals/${claimId}?account=${observer.id}`, 404, "Unrelated withdrawal reader", observer);
  await request(`${base}/receipt?account=${observer.id}&requestId=${fixture.original}`, 404,
    "Another account cannot read the withdrawn submission", observer);
  const pending = await queue();
  requireCheck(pending.length === 1 && id(pending[0].id) && pending[0].id !== claimId,
    "Expected only the new claim in the queue");
  await request(withdrawal, 409, "Stale withdrawal cannot consume replacement", { ...client, ...confirm });
  await checkSubmission(request, client, retryPlace, fixture.replacement, { status: "pending" }, "Replacement after recovery");
  const rows = await queue();
  requireCheck(rows.length === 1 && rows[0].id === pending[0].id, "Stale withdrawal changed the pending claim");
  await current({ status: "pending", claimId: rows[0].id });
  console.log("QMAPS recovered withdrawn and replacement receipts across rollback without replaying either submission.");
}

async function run(request, file, origin) {
  const openSessions = new Set();
  try {
    const { data: health } = await request("/health", 200, "Local database health");
    requireCheck(health?.service === "QMAPS" && health.database === "PostgreSQL", "Expected a local QMAPS PostgreSQL stack");
    const seed = phase === "baseline" ? randomBytes(8).toString("hex") : null;
    let fixture;
    if (seed) fixture = {
      version: 3, seed, actors: {}, listings: [],
      approval: randomUUID(), original: randomUUID(), replacement: randomUUID(),
    };
    else {
      try { fixture = JSON.parse(await file.readFile("utf8")); }
      catch { throw new FixtureError("Invalid private fixture file"); }
      requireCheck(validFixture(fixture), "Invalid private fixture receipt");
    }
    const checkOwnerColumns = phase === "owner-columns";
    if (!checkOwnerColumns) {
      const guestError = (await request(preferences, 401, "Guest preference access")).data;
      message(guestError, "Guest preference access", "Connexion requise");
    }

    const sessions = {};
    for (const role of checkOwnerColumns ? ["client"] : names) {
      const actor = seed ? { password: randomBytes(24).toString("base64url") } : fixture.actors[role];
      const handle = accountHandle(role, fixture.seed);
      const action = seed ? "register" : "login";
      const { cookie } = await request(`/accounts/${action}`, seed ? 201 : 200, `${role} ${action}`, {
        method: "POST", body: { handle, password: actor.password },
      });
      requireCheck(cookie, `${role}: missing browser session`);
      openSessions.add(cookie);
      const { data: viewer } = await request("/me", 200, `${role} current account`, { cookie });
      requireCheck(id(viewer?.id) && viewer.handle === handle && (seed || viewer.id === actor.id),
        `${role}: did not reconnect to the exact account`);
      if (seed) fixture.actors[role] = { id: viewer.id, password: actor.password };
      sessions[role] = { cookie, id: viewer.id };
    }
    const { client, observer, reviewer } = sessions;
    if (checkOwnerColumns) {
      const [first, second] = fixture.listings;
      const account = new URLSearchParams({ account: client.id });
      const name = editedListingName(fixture.seed);
      for (const [role, session] of [["Guest", {}], ["Owner", client]]) {
        const { data: place } = await request(`/places/${first}`, 200, `${role} listing with exact column grants`, session);
        requireCheck(place?.id === first && place.name === name && place.claimable === false,
          `${role} did not see the attributed listing`);
        const { data: entry } = await request(`/directory/${first}`, 200, `${role} directory with exact column grants`, session);
        requireCheck(entry?.id === first && entry.name === name, `${role} did not see the same directory entry`);
        await request("/directory/nearby?lat=45&lng=-73", 200, `${role} nearby search with exact column grants`, session);
      }
      const { data: rows } = await request(`/me/places?${account}`, 200, "Owner catalogue with exact column grants", client);
      requireCheck(Array.isArray(rows) && rows.length === 2 &&
        rows.some(row => row?.id === first && row.name === name && row.city === city && row.owner_operating_status_available === true) &&
        rows.some(row => row?.id === second && row.name === listingName(1, fixture.seed) && row.city === city),
        "The scoped owner catalogue and its capability flags must remain available with exact column grants");
      const { data: profile } = await request(`/places/${first}/profile?${account}`, 200, "Owner profile with exact column grants", client);
      requireCheck(profile?.id === first && profile.name === name && profile.description === null,
        "The scoped owner profile must remain available with exact column grants");
      const sections = {
        contact: ["phone", "website"],
        address: ["address", "city", "region", "postal_code", "latitude", "longitude"],
        categories: ["category_ids", "catalogue"],
        hours: ["hours_json", "hours"],
        "special-hours": ["special_hours"],
        history: ["founding_year", "business_history"],
        amenities: ["attributes", "expected"],
        attributes: ["payment_methods", "languages", "accessibility"],
      };
      for (const [section, fields] of Object.entries(sections)) {
        const label = `Owner section ${section} with exact column grants`;
        const { data: value } = await request(`/places/${first}/${section}?${account}`, 200, label, client);
        requireCheck(value?.id === first && fields.every(field => Object.hasOwn(value, field)),
          `${label}: wrong listing or incomplete projection`);
      }
      return;
    }
    requireCheck(new Set(names.map(role => sessions[role].id)).size === names.length,
      "The synthetic accounts must be distinct");
    const write = (session, place, action) => request(`${preferences}/${place}`, 204, `Synthetic ${action} preference`, {
      ...session, method: "PUT", body: { action, accountId: session.id },
    });
    const read = async (role, expected) => {
      const session = sessions[role];
      const label = `${role} saved preferences`;
      const { data: rows } = await request(`${preferences}?account=${session.id}`, 200, label, session);
      requireCheck(Array.isArray(rows) && rows.length === expected.length && expected.every(entry => rows.some(row =>
        row?.id === entry.id && row.city === (entry.dismissed ? null : city) && row.dismissed === entry.dismissed &&
        Array.isArray(row.category_ids) && row.category_ids.length === 0)), `${label}: unexpected consultations or dismissals`);
    };

    if (seed) {
      await read("client", []);
      await read("observer", []);
      const terms = "/me/publication-terms";
      const { data: termsRead } = await request(terms, 200, "Synthetic merchant terms", client);
      requireCheck(typeof termsRead?.version === "string" && /^\d{4}-\d{2}-\d{2}$/.test(termsRead.version),
        "Synthetic merchant terms: missing revision");
      const { data: consent } = await request(terms, 200, "Synthetic merchant terms receipt", {
        ...client, method: "PUT", body: { version: termsRead.version },
      });
      requireCheck(consent?.accepted === true, "Synthetic merchant terms were not accepted");
      for (const index of [0, 1, 2]) {
        const name = listingName(index, seed);
        const { data: place } = await request("/places", 201, "Synthetic listing creation", {
          ...client, method: "POST", body: { name, city, address: "1 rue Fictive" },
        });
        requireCheck(id(place?.id) && place.name === name, "Incorrect synthetic listing receipt");
        fixture.listings.push(place.id);
      }
      const [first, second] = fixture.listings;
      for (const role of ["client", "observer"]) {
        await write(sessions[role], first, "view");
        await write(sessions[role], second, "view");
        await read(role, [first, second].map(id => ({ id, dismissed: false })));
      }
      await write(client, first, "dismiss");
      await write(observer, second, "dismiss");
    }
    requireCheck(validFixture(fixture), "Invalid synthetic fixture identities");
    const [first, second, handoff] = fixture.listings;
    const handoffName = `  ${listingName(2, fixture.seed)}  `;
    const handoffDescription = "Description vérifiée sur la fiche attribuée.";
    const editedName = editedListingName(fixture.seed);
    async function readPublicListing(listing, name, description = null) {
      const { data: place } = await request(`/places/${listing}`, 200, "Guest listing identity");
      requireCheck(place?.id === listing && place.name === name && place.city === city && place.description === description,
        "Guest listing no longer matches the saved synthetic fixture");
    }
    async function readEditedOwnerList() {
      const { data: rows } = await request(`/me/places?account=${client.id}`, 200, "Persisted merchant listing identities", client);
      requireCheck(Array.isArray(rows) && rows.length === 2 &&
        rows.some(row => row?.id === first && row.name === editedName && row.city === city) &&
        rows.some(row => row?.id === second && row.name === listingName(1, fixture.seed) && row.city === city),
        "Persisted merchant listing identities: wrong selection or name");
    }
    async function readHandoffOwner() {
      const { data: rows } = await request(`/me/places?account=${observer.id}`, 200, "Transferred owner listing identities", observer);
      requireCheck(Array.isArray(rows) && rows.length === 1 && rows[0]?.id === handoff &&
        rows[0]?.name === handoffName && rows[0]?.city === city,
        "Transferred owner listing identities: wrong selection or missing listing");
    }
    const afterApproval = phase === "rollback" || phase === "resume";
    for (const [index, listing] of fixture.listings.entries()) {
      const name = afterApproval && index === 0 ? editedName :
        !seed && index === 2 ? handoffName : listingName(index, fixture.seed);
      await readPublicListing(listing, name, afterApproval && index === 2 ? handoffDescription : null);
    }
    async function checkPreferences() {
      await read("client", [{ id: second, dismissed: false }, { id: first, dismissed: true }]);
      await read("observer", [{ id: first, dismissed: false }, { id: second, dismissed: true }]);
    }
    // Read the retained state before any revisit. Rollback and recovery
    // must find the same opposite dismissals without rewriting either one.
    await checkPreferences();
    if (phase === "candidate") {
      await write(client, first, "view");
      await write(observer, second, "view");
      await checkPreferences();
    }
    const wrongScope = (await request(`${preferences}?account=${client.id}`, 409, "Changed preference account", observer)).data;
    message(wrongScope, "Changed preference account", "Session modifiée");

    if (phase === "resume") {
      await checkSubmission(request, observer, handoff, fixture.approval, { status: "approved" }, "Approved submission after recovery");
      const { data: profile } = await request(`/places/${handoff}/profile?account=${observer.id}`, 200,
        "Attributed profile after recovery", observer);
      requireCheck(profile?.id === handoff && profile.name === handoffName && profile.description === handoffDescription,
        "Recovery did not retain the newly attributed profile");
      await readEditedOwnerList();
      await readHandoffOwner();
      if (baselineHasClaims) await checkWithdrawal(request, fixture, sessions);
      return;
    }

    const claim = `/places/${first}/claim`;
    const claimsAvailable = phase === "candidate" || baselineHasClaims;
    const claimError = claimsAvailable ? [401, "Connexion requise"] : [404, "Introuvable"];
    message((await request(claim, claimError[0], "Guest claim route")).data, "Guest claim route", claimError[1]);
    const signedClaim = (await request(`${claim}?account=${observer.id}`, claimsAvailable ? 200 : 404,
      "Signed-in claim route", observer)).data;
    if (claimsAvailable) requireCheck(signedClaim?.status === "none", "Unexpected state for untouched synthetic claim");
    else message(signedClaim, "Signed-in claim route", "Introuvable");

    const profilePath = (viewer) => `/places/${first}/profile?account=${viewer.id}`;
    const historyPath = (viewer) => `/me/claims?account=${viewer.id}`;
    if (phase === "candidate") {
      const { data: profile } = await request(profilePath(client), 200, "Owned profile after upgrade", client);
      requireCheck(profile?.id === first && profile.name === listingName(0, fixture.seed) && profile.description === null,
        "Owned profile after upgrade: wrong listing or fields");
      message((await request(profilePath(observer), 404, "Non-owner profile after upgrade", observer)).data,
        "Non-owner profile after upgrade", "Introuvable");
      message((await request(profilePath(client), 409, "Changed profile account after upgrade", observer)).data,
        "Changed profile account after upgrade", "Session modifiée");

      const expected = { name: profile.name, description: profile.description };
      function checkEdit(value) {
        requireCheck(value?.id === first && value.name === editedName && value.description === expected.description,
          "Guarded profile edit after upgrade: wrong receipt or persisted fields");
      }
      const { data: saved } = await request(profilePath(client), 200, "Guarded profile edit after upgrade", {
        ...client, method: "PUT", body: { ...expected, name: editedName, expected },
      });
      checkEdit(saved);
      const staleLabel = "Stale profile revision after upgrade";
      message((await request(profilePath(client), 409, staleLabel, {
        ...client, method: "PUT", body: { ...expected, expected },
      })).data, staleLabel, "La fiche a changé depuis sa lecture");
      const { data: compatible } = await request(profilePath(client), 200, "Compatible profile edit after upgrade", {
        ...client, method: "PUT", body: { name: editedName, description: "" },
      });
      checkEdit(compatible);
      checkEdit((await request(profilePath(client), 200, "Persisted private profile after upgrade", client)).data);
      await readPublicListing(first, editedName);
      await readEditedOwnerList();

      message((await request("/me/claims", 401, "Guest claim history after upgrade")).data,
        "Guest claim history after upgrade", "Connexion requise");
      const { data: history } = await request(historyPath(observer), 200, "Own legacy claim history after upgrade", observer);
      requireCheck(Array.isArray(history?.items) && history.items.length === 1 && history.nextAfter === null,
        "Own legacy claim history after upgrade: expected one saved request");
      const [previous] = history.items;
      requireCheck(previous?.placeId === second && previous.name === listingName(1, fixture.seed) && previous.status === "rejected" &&
        typeof previous.createdAt === "string" && Date.parse(previous.createdAt) === Date.parse("2026-02-28T12:00:00Z") &&
        Object.keys(previous).sort().join(",") === "createdAt,name,placeId,status",
        "Own legacy claim history after upgrade: unexpected state or projection");
      const { data: otherHistory } = await request(historyPath(client), 200, "Separate claim history after upgrade", client);
      checkSeparateHistory(otherHistory);
      message((await request(historyPath(observer), 409, "Changed claim history account after upgrade", client)).data,
        "Changed claim history account after upgrade", "Session modifiée");

      const claimPath = viewer => `/places/${handoff}/claim?account=${viewer.id}`;
      const candidateHandoff = (await request(`/places/${handoff}`, 200, "Preexisting claimable guest listing")).data;
      requireCheck(candidateHandoff?.id === handoff && candidateHandoff.claimable === true,
        "Preexisting synthetic listing is not claimable after upgrade");
      const requestId = fixture.approval;
      const submission = (await request(claimPath(observer), 200, "Persisted claim submission after upgrade", {
        ...observer, method: "POST", body: {
          requestId, contactName: "Demandeur de recette", email: "demandeur@example.invalid",
          message: "Vérification de l’attribution sur le volume de recette.",
        },
      })).data;
      requireCheck(submission?.status === "pending" && submission.requestId === requestId,
        "Claim submission after upgrade did not confirm the exact request");
      const queuePath = `/console/claims?account=${reviewer.id}`;
      const { data: queue } = await request(queuePath, 200, "Admin queue after upgraded claim", reviewer);
      requireCheck(Array.isArray(queue), "Admin queue did not return claim rows");
      const entries = queue.filter(row => row?.placeId === handoff);
      requireCheck(entries.length === 1 && id(entries[0]?.id) && entries[0]?.placeName === handoffName &&
        entries[0]?.approvalAvailable === true, "Admin queue did not show the exact eligible claim");
      const [entry] = entries;
      const decision = (await request(`/console/claims/${entry.id}/approve?account=${reviewer.id}`, 200, "Approve upgraded claim", {
        ...reviewer, method: "POST", body: { confirmed: { reviewVersion: entry.reviewVersion } },
      })).data;
      requireCheck(decision?.status === "approved", "Admin approval did not confirm the claim");
      const receipt = (await request(`/console/claims/${entry.id}?account=${reviewer.id}`, 200, "Exact upgraded claim decision", reviewer)).data;
      requireCheck(receipt?.id === entry.id && receipt.status === "approved" && receipt.decidedByViewer === true &&
        receipt.attributionConfirmed === true, "Upgraded decision receipt did not confirm attribution");
      const result = (await request(claimPath(observer), 200, "Claimant management status after approval", observer)).data;
      requireCheck(result?.status === "approved" && result.managementAvailable === true,
        "Approved applicant cannot access management");
      const ownerPath = viewer => `/places/${handoff}/profile?account=${viewer.id}`;
      const owned = (await request(ownerPath(observer), 200, "Exact profile of the newly approved owner", observer)).data;
      requireCheck(owned?.id === handoff && owned.name === handoffName && owned.description === null,
        "The newly approved owner cannot read the exact profile");
      const original = { name: owned.name, description: owned.description };
      const firstDescription = "Description de recette envoyée avec le nom inchangé.";
      const { data: fullProfileReceipt } = await request(ownerPath(observer), 200, "Full profile edit with the original name", {
        ...observer, method: "PUT", body: { name: original.name, description: firstDescription, expected: original },
      });
      requireCheck(fullProfileReceipt?.id === handoff && fullProfileReceipt.name === handoffName &&
        fullProfileReceipt.description === firstDescription, "Full profile edit normalized the unchanged imported name");
      await readPublicListing(handoff, handoffName, firstDescription);
      console.log("QMAPS owner profile saves a full revision with the exact unchanged imported name.");

      const descriptionWrite = { description: handoffDescription, expected: { ...original, description: firstDescription } };
      const { data: descriptionReceipt } = await request(ownerPath(observer), 200, "Description-only edit for the new owner", {
        ...observer, method: "PUT", body: descriptionWrite,
      });
      requireCheck(descriptionReceipt?.id === handoff && descriptionReceipt.name === handoffName &&
        descriptionReceipt.description === handoffDescription, "Description edit altered the imported name or returned the wrong receipt");
      const staleDescription = await request(ownerPath(observer), 409, "Stale description-only revision", {
        ...observer, method: "PUT", body: { ...descriptionWrite, description: "Cette version ne doit pas remplacer la description." },
      });
      message(staleDescription.data, "Stale description-only revision", "La fiche a changé depuis sa lecture");
      const { data: reread } = await request(ownerPath(observer), 200, "Read the exact saved description", observer);
      requireCheck(reread?.id === handoff && reread.name === handoffName && reread.description === handoffDescription,
        "The name and description did not persist in the private profile");
      await readPublicListing(handoff, handoffName, handoffDescription);
      const attributedGuest = (await request(`/places/${handoff}`, 200, "Attributed guest listing")).data;
      requireCheck(attributedGuest?.id === handoff && attributedGuest.claimable === false,
        "The approved listing still appears claimable");
      message((await request(ownerPath(client), 404, "Unrelated account after approval", client)).data,
        "Unrelated account after approval", "Introuvable");
      await readEditedOwnerList();
      await readHandoffOwner();

      // This volume has its own authentication budget. Exercise the
      // production read-only verifier before the separate browser smoke stack.
      const browserPrefix = "/api/v1/browser/";
      await verifyAuthenticatedRouting({
        QMAPS_QA_MERCHANT_HANDLE: accountHandle("observer", fixture.seed),
        QMAPS_QA_MERCHANT_PASSWORD: fixture.actors.observer.password,
        QMAPS_QA_PLACE_ID: handoff,
      }, async (address, options) => {
        const url = new URL(address);
        requireCheck(url.pathname.startsWith(browserPrefix), "Expected a browser route in the approval verifier");
        requireCheck(options.method === "GET" || (options.method === "POST" &&
          ["accounts/login", "accounts/logout"].some(action => url.pathname === browserPrefix + action)),
        "The approval verifier may only write sessions");
        return fetch(origin + url.pathname.slice(4) + url.search, options);
      }, () => {}, "approved-claim");
      console.log("Read-only approved claim QA: exact merchant claim and management access confirmed; unrelated contexts refused on all three aliases.");
    } else if (baselineHasClaims) {
      const { data: profile } = await request(profilePath(client), 200, "Previous API owner profile", client);
      requireCheck(profile?.id === first && profile.name === (seed ? listingName(0, fixture.seed) : editedName) &&
        profile.description === null, "Previous API owner profile: wrong listing or revision");
      message((await request(profilePath(observer), 404, "Previous API non-owner profile", observer)).data,
        "Previous API non-owner profile", "Introuvable");

      const { data: ownHistory } = await request(historyPath(observer), 200, "Previous API own claim history", observer);
      const { data: otherHistory } = await request(historyPath(client), 200, "Previous API separate claim history", client);
      checkSeparateHistory(otherHistory);
      if (seed) {
        requireCheck(Array.isArray(ownHistory?.items) && ownHistory.items.length === 0 && ownHistory.nextAfter === null,
          "Previous API unexpectedly found a claim before seeding");
      } else {
        requireCheck(Array.isArray(ownHistory?.items) && ownHistory.items.length === 2 && ownHistory.nextAfter === null &&
          ownHistory.items.some(row => row?.placeId === second && row.status === "rejected") &&
          ownHistory.items.some(row => row?.placeId === handoff && row.status === "approved"),
          "Previous API did not preserve both exact claim decisions after rollback");
        const { data: approved } = await request(`/places/${handoff}/claim?account=${observer.id}`, 200,
          "Previous API approved claimant status after rollback", observer);
        requireCheck(approved?.status === "approved" && approved.managementAvailable === true,
          "Previous API no longer confirms the claimant's management access");
        const { data: handoffProfile } = await request(`/places/${handoff}/profile?account=${observer.id}`, 200,
          "Previous API newly attributed profile after rollback", observer);
        requireCheck(handoffProfile?.id === handoff && handoffProfile.name === handoffName &&
          handoffProfile.description === handoffDescription, "Previous API did not retain the newly attributed owner's profile");
        await readEditedOwnerList();
        await readHandoffOwner();
        console.log("QMAPS previous API confirms the same claimant's approval and private owner profile after rollback.");
      }
    } else {
      message((await request(profilePath(client), 404, "Legacy owner profile route", client)).data, "Legacy owner profile route", "Introuvable");
      message((await request(historyPath(observer), 404, "Legacy claim history route", observer)).data, "Legacy claim history route", "Introuvable");
      if (phase === "rollback") {
        const oldHandoff = `/places/${handoff}/profile?account=${observer.id}`;
        message((await request(oldHandoff, 404, "Legacy handoff profile route", observer)).data,
          "Legacy handoff profile route", "Introuvable");
        await readEditedOwnerList();
        await readHandoffOwner();
      }
    }
    if (baselineHasClaims) await checkWithdrawal(request, fixture, sessions);
    if (seed) await file.writeFile(JSON.stringify(fixture) + "\n", "utf8");
  } finally {
    const closed = await Promise.allSettled([...openSessions].map(cookie =>
      request("/accounts/logout", 204, "Synthetic session cleanup", { method: "POST", cookie })));
    requireCheck(closed.every(result => result.status === "fulfilled"), "Could not close a synthetic session");
  }
}

try {
  requireCheck(["baseline", "candidate", "rollback", "resume", "owner-columns"].includes(phase) && !extra.length && filename &&
    isAbsolute(filename) && resolve(filename) === filename, "Usage: release-upgrade-fixture.mjs <baseline|candidate|rollback|resume|owner-columns> <privateFile>");
  const origin = process.env.QMAPS_TEST_ORIGIN ?? "";
  const port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(origin)?.[1];
  requireCheck(port && Number(port) >= 1024 && Number(port) <= 65535 && origin.endsWith(`:${port}`), "Expected an explicit disposable loopback origin");
  const parent = await lstat(dirname(filename));
  requireCheck(parent.isDirectory() && (parent.mode & 0o777) === 0o700 && parent.uid === process.getuid(),
    "Fixture directory must be private and owned by the runner");
  const file = await open(filename, constants.O_NOFOLLOW | constants.O_NONBLOCK | (phase === "baseline"
    ? constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY : constants.O_RDONLY), 0o600);
  try {
    const stats = await file.stat();
    requireCheck(stats.isFile() && stats.nlink === 1 && (stats.mode & 0o777) === 0o600 && stats.uid === process.getuid() &&
      stats.size <= 8_192, "Fixture file must be private, regular and bounded");
    await run(transport(origin), file, origin);
  } finally {
    await file.close();
  }
  if (phase === "owner-columns") console.log("QMAPS owner catalogue, capability flags and exact editor reads verified under column grants.");
  else console.log(`QMAPS release ${phase}: exact listings, isolated consultations and dismissals, and claim route verified`);
  if (phase === "candidate") console.log("QMAPS upgraded volume: exact owner profile and isolated nonempty legacy claim history verified.");
  if (phase === "candidate") console.log("QMAPS upgraded volume: guarded owner profile edit and stale revision verified.");
  if (phase === "candidate") console.log("QMAPS migrated volume confirms claim approval and exact newly owned profile.");
  if (phase === "candidate") console.log("QMAPS new owner's description-only edit preserves the imported name exactly.");
  if (phase === "rollback") console.log("QMAPS guarded profile edit persists in the old API public listing and owner list after rollback.");
  if (phase === "rollback") console.log("QMAPS approved claim ownership persists in the old API after image rollback.");
  if (phase === "rollback") console.log("QMAPS imported name and isolated description edit persist in the old API.");
  if (phase === "resume") console.log("QMAPS candidate recovered the approved submission and owner profile after rollback.");
} catch (error) {
  console.error("QMAPS isolated release fixture failed: " + (error instanceof FixtureError ? error.message : "unexpected local error"));
  process.exitCode = 1;
}
