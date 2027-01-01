import assert from "node:assert/strict";

// Called only on the disposable routing stack, before the legacy profile edits.
export async function verifyOwnedProfileRecovery({ localApi, place, owner, observer, sql }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const account = owner.user_id;
  async function request(browser, { section = "profile", member = owner, expectedAccount = member?.user_id, data, status = 200 } = {}) {
    const path = "/v1/" + (browser ? "browser/" : "") + "places/" + place.id + "/" + section;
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
      code: section + "_update_not_attempted", error: "Enregistrement indisponible. Réessayez dans quelques instants.",
    } : { error: readErrors[section] });
    return result;
  }

  const readErrors = {
    profile: "Lecture du profil temporairement indisponible.",
    contact: "Lecture des coordonnées temporairement indisponible.",
    address: "Lecture de l’adresse temporairement indisponible.",
  };
  const initial = await request(true);
  const contact = await request(true, { section: "contact" });
  const address = await request(true, { section: "address" });
  const updateContact = { phone: "514 555-0147", website: null,
    expected: { phone: contact.phone, website: contact.website } };
  const updateAddress = { address: "1 rue Exemple", city: "Laval", region: null, postal_code: null,
    expected: { address: address.address, city: address.city, region: address.region, postal_code: address.postal_code } };
  const expected = { name: initial.name, description: initial.description };
  const name = "Nom temporaire de recette";
  const description = "Description de recette";
  const legacy = "qmaps_edit_owned_place_profile(uuid,text,text)";
  const combined = { name, description, expected };
  const editors = [
    ["profile", initial, legacy, { name, description }],
    ["profile", initial, "qmaps_edit_owned_place_profile_guarded(uuid,text,text,text,text)", combined],
    ["profile", initial, "qmaps_edit_owned_place_description_guarded(uuid,text,text,text)", { description, expected }],
    ["contact", contact, "qmaps_edit_owned_place_contact_guarded(uuid,text,text,text,text)", updateContact],
    ["address", address, "qmaps_edit_owned_place_address_guarded(uuid,text,text,text,text,text,text,text,text)", updateAddress],
  ];
  for (const [section, original, signature, data] of editors) {
    const [routine, args] = signature.split("(");
    const fn = "public." + signature;
    const parked = "public." + routine + "_qa(" + args;
    for (const rename of [false, true]) {
      sql(rename ? "ALTER FUNCTION " + fn + " RENAME TO " + routine + "_qa;"
        : "REVOKE EXECUTE ON FUNCTION " + fn + " FROM authenticated;");
      try {
        for (const browser of [true, false]) {
          await request(browser, { section, member: null, data, status: 401 });
          await request(browser, { section, member: observer, expectedAccount: account, data, status: 409 });
          await request(browser, { section, data: { ...data, unexpected: true }, status: 400 });
          await request(browser, { section, data, status: 503 });
          if (rename && signature === legacy) {
            // A combined edit calls the parked routine. The guarded rename
            // still performs its own revision check without that dependency.
            await request(browser, { section, data: combined, status: 503 });
            await request(browser, { section, status: 409, data: {
              name, description: initial.description, expected: { ...expected, name: "Révision périmée" },
            } });
          }
          assert.deepEqual(await request(browser, { section }), original);
        }
      } finally {
        sql(rename ? "ALTER FUNCTION " + parked + " RENAME TO " + routine + ";"
          : "GRANT EXECUTE ON FUNCTION " + fn + " TO authenticated;");
      }
    }
  }

  // Each reader must work with just its own column grants. A missing
  // column in one section must not interfere with either other section.
  const readers = [
    ["profile", initial, "name,description", "description", combined],
    ["contact", contact, "phone,website", "website", updateContact],
    ["address", address, "address,city,region,postal_code,latitude,longitude", "latitude", updateAddress],
  ];
  const common = "id,owner_user_id";
  const table = "public.businesses";
  for (const [section, original, fields, missing, data] of readers) {
    const required = common + "," + fields;
    const remaining = [common, ...readers.map(([, , columns]) => columns)].join(",")
      .split(",").filter(column => column !== missing).join(",");
    sql("BEGIN; REVOKE SELECT ON " + table + " FROM authenticated; " +
      "GRANT SELECT (" + remaining + ") ON " + table + " TO authenticated; COMMIT;");
    try {
      for (const browser of [true, false]) {
        await request(browser, { section, member: null, status: 401 });
        await request(browser, { section, member: observer, expectedAccount: account, status: 409 });
        await request(browser, { section, status: 503 });
        for (const [other, snapshot] of readers) {
          if (other !== section) assert.deepEqual(await request(browser, { section: other }), snapshot);
        }
      }
      sql("BEGIN; REVOKE SELECT (" + remaining + ") ON " + table + " FROM authenticated; " +
        "GRANT SELECT (" + required + ") ON " + table + " TO authenticated; COMMIT;");
      for (const browser of [true, false]) assert.deepEqual(await request(browser, { section }), original);
    } finally {
      sql("BEGIN; REVOKE SELECT ON " + table + " FROM authenticated; " +
        "GRANT SELECT ON " + table + " TO authenticated; COMMIT;");
    }
    for (const browser of [true, false]) {
      await request(browser, { section, member: observer, status: 404 });
      await request(browser, { section, member: observer, data, status: 404 });
      assert.deepEqual(await request(browser, { section }), original);
    }
  }
  console.log("Owner profile, contact and address: 22 interrupted writes and 6 interrupted reads, original values preserved.");
}
