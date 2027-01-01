import assert from "node:assert/strict";

// Called only on the disposable routing stack, before the legacy profile edits.
export async function verifyOwnedProfileRecovery({ localApi, place, owner, observer, sql }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const account = owner.user_id;
  async function request(browser, { member = owner, expectedAccount = member?.user_id, data, status = 200 } = {}) {
    const path = "/v1/" + (browser ? "browser/" : "") + "places/" + place.id + "/profile";
    const url = new URL(path, origin);
    if (expectedAccount) url.searchParams.set("account", expectedAccount);
    const method = data ? "PUT" : "GET";
    const response = await fetch(url, {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        ...(browser && { Origin: "https://qmaps.ca" }),
        ...(member && (browser ? { Cookie: "__Host-qmaps_session=" + member.token } : { Authorization: "Bearer " + member.token })),
        ...(data && { "Content-Type": "application/json" }),
      },
      body: data && JSON.stringify(data),
    });
    assert.equal(response.status, status, method + " " + path);
    assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/);
    const result = await response.json();
    if (status === 503) assert.deepEqual(result, data ? {
      code: "profile_update_not_attempted", error: "Enregistrement indisponible. Réessayez dans quelques instants.",
    } : { error: "Lecture du profil temporairement indisponible." });
    return result;
  }

  const initial = await request(true);
  const expected = { name: initial.name, description: initial.description };
  const name = "Nom temporaire de recette";
  const description = "Description de recette";
  const legacy = "qmaps_edit_owned_place_profile(uuid,text,text)";
  const combined = { name, description, expected };
  const editors = [
    [legacy, { name, description }],
    ["qmaps_edit_owned_place_profile_guarded(uuid,text,text,text,text)", combined],
    ["qmaps_edit_owned_place_description_guarded(uuid,text,text,text)", { description, expected }],
  ];
  for (const [signature, data] of editors) {
    const [routine, args] = signature.split("(");
    const fn = "public." + signature;
    const parked = "public." + routine + "_qa(" + args;
    for (const rename of [false, true]) {
      sql(rename ? "ALTER FUNCTION " + fn + " RENAME TO " + routine + "_qa;"
        : "REVOKE EXECUTE ON FUNCTION " + fn + " FROM authenticated;");
      try {
        for (const browser of [true, false]) {
          await request(browser, { member: null, data, status: 401 });
          await request(browser, { member: observer, expectedAccount: account, data, status: 409 });
          await request(browser, { data: { ...data, unexpected: true }, status: 400 });
          await request(browser, { data, status: 503 });
          if (rename && signature === legacy) {
            // A combined edit calls the parked routine. The guarded rename
            // still performs its own revision check without that dependency.
            await request(browser, { data: combined, status: 503 });
            await request(browser, { status: 409, data: {
              name, description: initial.description, expected: { ...expected, name: "Révision périmée" },
            } });
          }
          assert.deepEqual(await request(browser), initial);
        }
      } finally {
        sql(rename ? "ALTER FUNCTION " + parked + " RENAME TO " + routine + ";"
          : "GRANT EXECUTE ON FUNCTION " + fn + " TO authenticated;");
      }
    }
  }

  // The fixture starts with table-level SELECT. Column-level SELECT on all
  // four needed columns is equally valid and must not disable this reader.
  const table = "public.businesses";
  const columns = "id,name,owner_user_id,description";
  sql("BEGIN; REVOKE SELECT ON " + table + " FROM authenticated; " +
    "GRANT SELECT (id,name,owner_user_id) ON " + table + " TO authenticated; COMMIT;");
  try {
    for (const browser of [true, false]) {
      await request(browser, { member: null, status: 401 });
      await request(browser, { member: observer, expectedAccount: account, status: 409 });
      await request(browser, { status: 503 });
    }
    sql("GRANT SELECT (description) ON " + table + " TO authenticated;");
    for (const browser of [true, false]) assert.deepEqual(await request(browser), initial);
  } finally {
    sql("BEGIN; REVOKE SELECT (" + columns + ") ON " + table + " FROM authenticated; " +
      "GRANT SELECT ON " + table + " TO authenticated; COMMIT;");
  }
  for (const browser of [true, false]) {
    await request(browser, { member: observer, status: 404 });
    await request(browser, { member: observer, data: combined, status: 404 });
    assert.deepEqual(await request(browser), initial);
  }
  console.log("Owner profile: 14 interrupted writes and 2 interrupted reads, original profile and sessions preserved.");
}
