import assert from "node:assert/strict";

// Called only on the disposable routing stack, before the legacy profile edits.
export async function verifyOwnedProfileRecovery({ localApi, place, owner, observer, sql }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const account = owner.user_id;
  async function request(browser, { section = "profile", member = owner, expectedAccount = member?.user_id, data, status = 200 } = {}) {
    const route = section === "catalogue" ? "me/places" :
      section === "claims" ? "me/claims" : "places/" + place.id + "/" + section;
    const path = "/v1/" + (browser ? "browser/" : "") + route;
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
      code: section.replace("-", "_") + "_update_not_attempted", error: "Enregistrement indisponible. Réessayez dans quelques instants.",
    } : { error: readErrors[section] });
    return result;
  }

  const readErrors = {
    catalogue: "Lecture de vos commerces temporairement indisponible.",
    claim: "Service de revendication temporairement indisponible",
    claims: "Suivi des demandes temporairement indisponible",
    "hours": "Lecture des horaires temporairement indisponible.",
    "special-hours": "Lecture des heures spéciales temporairement indisponible.",
    "history": "Lecture de l’histoire temporairement indisponible.",
    "amenities": "Lecture des commodités temporairement indisponible.",
    "attributes": "Lecture des attributs temporairement indisponible.",
    "categories": "Lecture des catégories temporairement indisponible.",
    profile: "Lecture du profil temporairement indisponible.",
    contact: "Lecture des coordonnées temporairement indisponible.",
    address: "Lecture de l’adresse temporairement indisponible.",
  };
  // The catalogue needs the city, but the ownership projection in the
  // claim read does not. Neither response may imply a lost grant on outage.
  const catalogue = await request(true, { section: "catalogue" });
  assert.ok(catalogue.some(item => item.id === place.id));
  const claim = await request(true, { section: "claim" });
  const history = await request(true, { section: "claims" });
  const fields = ["id", "owner_user_id", "name", "status", "is_active", "city"];
  const demo = "public.qmaps_is_demo_place(uuid,text)";
  for (const missing of [...fields, "execute", "routine"]) {
    const available = fields.filter(field => field !== missing).join(",");
    const [suspend, restore] = missing === "routine" ? [
      "ALTER FUNCTION " + demo + " RENAME TO qmaps_paused_demo_place;",
      "ALTER FUNCTION public.qmaps_paused_demo_place(uuid,text) RENAME TO qmaps_is_demo_place;",
    ] : missing === "execute" ? [
      "REVOKE EXECUTE ON FUNCTION " + demo + " FROM authenticated;",
      "GRANT EXECUTE ON FUNCTION " + demo + " TO authenticated;",
    ] : [
      "BEGIN; REVOKE SELECT ON public.businesses FROM authenticated; " +
        "GRANT SELECT (" + available + ") ON public.businesses TO authenticated; COMMIT;",
      "BEGIN; REVOKE SELECT ON public.businesses FROM authenticated; " +
        "GRANT SELECT ON public.businesses TO authenticated; COMMIT;",
    ];
    sql(suspend);
    try {
      for (const browser of [true, false]) {
        for (const section of ["catalogue", "claim", "claims"]) {
          await request(browser, { section, member: null, status: 401 });
          await request(browser, { section, member: observer, expectedAccount: account, status: 409 });
          if (section === "claim" && missing === "city") {
            assert.deepEqual(await request(browser, { section }), claim);
          } else if (section === "claims" && ["city", "status"].includes(missing)) {
            // The history routine resolves visibility itself. Its additional
            // ownership check does not need to read the city or listing status.
            assert.deepEqual(await request(browser, { section }), history);
          } else {
            await request(browser, { section, status: 503 });
          }
        }
      }
    } finally {
      sql(restore);
    }
    for (const browser of [true, false]) {
      assert.deepEqual(await request(browser, { section: "claim" }), claim);
      assert.deepEqual(await request(browser, { section: "claims" }), history);
      const current = await request(browser, { section: "catalogue" });
      assert.deepEqual(current.find(item => item.id === place.id), catalogue.find(item => item.id === place.id));
      const other = await request(browser, { section: "catalogue", member: observer });
      assert.ok(!other.some(item => item.id === place.id));
    }
  }
  console.log("Merchant catalogue, claim and history: 42 interrupted reads, 96 session checks and recovery verified.");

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
  const sections = [
    ["hours", "hours_json,hours", "hours_json", "qmaps_set_owned_place_hours_guarded(uuid,jsonb,text,jsonb)"],
    ["special-hours", "special_hours", "special_hours", "qmaps_set_owned_place_special_hours_guarded(uuid,jsonb,jsonb)"],
    ["history", "founding_year,business_history", "business_history", "qmaps_set_owned_place_history_guarded(uuid,integer,text,integer,text)"],
    ["amenities", "attributes,amenities", "amenities", "qmaps_set_owned_place_amenities_guarded(uuid,jsonb,text[],jsonb,jsonb,text[])"],
    ["attributes", "payment_methods,languages,accessibility", "languages", "qmaps_set_owned_place_attributes_guarded(uuid,text[],text[],text[],text[],text[],text[])"],
    ["categories", "", "", "qmaps_set_owned_place_categories_guarded(uuid,uuid[],uuid[])"],
  ];
  const snapshots = {};
  for (const [section] of sections) snapshots[section] = await request(true, { section });
  const closed = { closed: true, blocks: [] };
  const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  const { payment_methods, languages, accessibility } = snapshots.attributes;
  const { founding_year, business_history } = snapshots.history;
  const edits = {
    hours: { hours_json: Object.fromEntries(days.map(day => [day, closed])), expected: snapshots.hours.hours_json },
    "special-hours": { special_hours: { "2027-01-01": closed }, expected: snapshots["special-hours"].special_hours },
    history: { founding_year: 2012, business_history: "Notre histoire", expected: { founding_year, business_history } },
    amenities: { attributes: { boolean: { "Offers Takeout": true }, single: {}, multi: {} }, expected: snapshots.amenities.expected },
    attributes: { payment_methods: [], languages: ["Français"], accessibility: [], expected: { payment_methods, languages, accessibility } },
    categories: { category_ids: [], expected: snapshots.categories.category_ids },
  };
  const editors = [
    ...sections.map(([section, , , signature]) => [section, snapshots[section], signature, edits[section]]),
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
    ...sections.filter(([, fields]) => fields).map(([section, fields, missing]) =>
      [section, snapshots[section], fields, missing, edits[section]]),
    ["profile", initial, "name,description", "description", combined],
    ["contact", contact, "phone,website", "website", updateContact],
    ["address", address, "address,city,region,postal_code,latitude,longitude", "latitude", updateAddress],
  ];
  const common = "id,owner_user_id";
  const table = "public.businesses";
  for (const [section, original, fields, missing, data] of readers) {
    const required = common + "," + fields;
    const remaining = [common, "is_active", ...readers.map(([, , columns]) => columns)].join(",")
      .split(",").filter(column => column !== missing).join(",");
    sql("BEGIN; REVOKE SELECT ON " + table + " FROM authenticated; " +
      "GRANT SELECT (" + remaining + ") ON " + table + " TO authenticated; COMMIT;");
    try {
      for (const browser of [true, false]) {
        await request(browser, { section, member: null, status: 401 });
        await request(browser, { section, member: observer, expectedAccount: account, status: 409 });
        await request(browser, { section, status: 503 });
        // History must read back the saved row within the transaction.
        if (section === "history") await request(browser, { section, data, status: 503 });
        assert.deepEqual(await request(browser, { section: "categories" }), snapshots.categories);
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
  // A catalogue outage must not be confused with loss of ownership.
  // A clear additionally needs to confirm the empty mapping under the lock.
  const section = "categories", data = edits.categories;
  for (const [relation, available, missing] of [
    ["businesses", "id,owner_user_id,hours_json,hours", "is_active"],
    ["categories", "id,slug,name,icon,is_active", "sort_order"],
    ["business_categories", "category_id", "business_id"],
  ]) {
    sql("BEGIN; REVOKE SELECT ON public." + relation + " FROM authenticated; " +
      "GRANT SELECT (" + available + ") ON public." + relation + " TO authenticated; COMMIT;");
    try {
      for (const browser of [true, false]) {
        await request(browser, { section, member: null, status: 401 });
        await request(browser, { section, member: observer, expectedAccount: account, status: 409 });
        await request(browser, { section, status: 503 });
        if (missing !== "sort_order") await request(browser, { section, data, status: 503 });
        assert.deepEqual(await request(browser, { section: "hours" }), snapshots.hours);
      }
      sql("GRANT SELECT (" + missing + ") ON public." + relation + " TO authenticated;");
      for (const browser of [true, false]) assert.deepEqual(await request(browser, { section }), snapshots.categories);
    } finally {
      sql("BEGIN; REVOKE SELECT ON public." + relation + " FROM authenticated; " +
        "GRANT SELECT ON public." + relation + " TO authenticated; COMMIT;");
    }
  }
  for (const browser of [true, false]) {
    await request(browser, { section, member: observer, status: 404 });
    await request(browser, { section, member: observer, data, status: 404 });
  }
  console.log("Nine owner sections: 52 interrupted writes and 22 interrupted reads, original values preserved.");
}
