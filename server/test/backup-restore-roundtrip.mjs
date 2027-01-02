import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { verifyDisposableRoutingStack } from "./disposable-routing-stack.mjs";

// The registry must list exactly the numbered upgrades shipped with this
// revision, in filename order — computed here so CI fails when they diverge.
const upgradeFiles = readdirSync(new URL("../db/upgrades/", import.meta.url))
  .filter(name => /^[0-9]{3}-[a-z0-9.-]+\.sql$/.test(name)).sort();
const upgradeFingerprint = createHash("md5").update(upgradeFiles.join("\n")).digest("hex");
assert.ok(upgradeFiles.length > 0, "Les migrations numérotées du dépôt sont introuvables.");

const [apiContainer, dbContainer, archive, ...extra] = process.argv.slice(2);
assert.ok(extra.length === 0 && /^\/var\/backups\/qmaps\/qmaps-\d{8}T\d{6}Z-\d+\.dump$/.test(archive ?? ""),
  "Une archive de sauvegarde QMAPS et les deux conteneurs jetables sont requis.");
const { docker } = verifyDisposableRoutingStack(apiContainer, dbContainer);
const postgres = ["-h", "/var/run/postgresql", "-U", "postgres"];
const sql = readFileSync(new URL("./backup-restore-evidence.sql", import.meta.url), "utf8");
const suffix = randomBytes(6).toString("hex");
const partial = "/tmp/qmaps-ci-no-posts-" + suffix + ".dump";
const stale = "/tmp/qmaps-ci-stale-receipt-" + suffix + ".dump";
const accountColumns = "/tmp/qmaps-ci-account-columns-" + suffix + ".dump";

function execute(command, args, input) {
  try {
    return docker(["exec", ...(input === undefined ? [] : ["-i"]), dbContainer, command, ...args], input);
  } catch {
    // subprocess stderr can contain row values after a failed restoration.
    throw new Error("La commande de recette a échoué (" + command + ").");
  }
}

function evidence(database) {
  return JSON.parse(execute("psql", [...postgres, "-XqAt", "--set=ON_ERROR_STOP=1", "-d", database], sql));
}

function withDatabase(template, name, inspect) {
  execute("createdb", [...postgres, "--template=" + template, name]);
  try {
    return inspect(name);
  } finally {
    execute("dropdb", [...postgres, "--if-exists", name]);
  }
}

function restore(copy, name, inspect = evidence) {
  return withDatabase("template0", name, database => {
    execute("pg_restore", [...postgres, "--exit-on-error", "--dbname=" + database, copy]);
    return inspect(database);
  });
}

function complete(result) {
  return result.migrationRows === upgradeFiles.length &&
    result.migrationFingerprint === upgradeFingerprint &&
    result.publicPosts === 1 && result.clientRows === 1 && result.visitedAndRemoved === 1 &&
    result.observerRows === 0 && result.privateAccountsProtected === true &&
    [result.ownershipFingerprint, result.postFingerprint, result.preferenceFingerprint]
      .every(value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value));
}

const original = evidence("qmaps");
assert.ok(complete(original), "Les données synthétiques attendues doivent exister avant la comparaison.");
const checker = "/opt/qmaps/server/db/verify-backup.sh";
const expectedDigest = execute("sha256sum", [archive]).split(/\s+/)[0];
assert.match(expectedDigest, /^[a-f0-9]{64}$/);
const different = (expectedDigest[0] === "0" ? "1" : "0") + expectedDigest.slice(1);
for (const badDigest of [different, "", expectedDigest.slice(1)]) {
  assert.throws(() => docker(["exec", dbContainer, "sh", checker, archive, badDigest]),
    error => error.status === 1 && /^Archive does not match the recorded SHA-256$/m.test(error.stderr ?? ""),
    "La restauration doit refuser une empreinte erronée, vide ou tronquée.");
}
const backupReport = execute("sh", [checker, archive, expectedDigest]);
assert.match(backupReport, /^recorded_sha256_verified true$/m);
assert.match(backupReport, /^claim_workflow_restored true$/m);
assert.match(backupReport, /^directory_preferences_restored true$/m);
assert.equal(backupReport.match(/^archive_sha256 (.+)$/m)?.[1], expectedDigest);
assert.match(backupReport, /^archive_sha256 [a-f0-9]{64}$/m, "Le vérificateur doit publier le SHA-256 de l'archive.");
assert.match(backupReport, /^archive_bytes [1-9][0-9]*$/m, "Le vérificateur doit publier la taille de l'archive.");
assert.match(backupReport, /^archive_toc_entries [1-9][0-9]*$/m, "Le vérificateur doit inspecter un TOC PostgreSQL non vide.");
const sourceCounts = JSON.parse(backupReport.match(/^source_counts_before (.+)$/m)?.[1] ?? "null");
const restoredCounts = JSON.parse(backupReport.match(/^restored_counts (.+)$/m)?.[1] ?? "null");
const sourceCountsAfter = JSON.parse(backupReport.match(/^source_counts_after (.+)$/m)?.[1] ?? "null");
assert.deepEqual(restoredCounts, sourceCounts, "Les décomptes source et restaurés doivent être identiques.");
assert.deepEqual(sourceCountsAfter, sourceCounts, "La source doit rester stable pendant la vérification.");
assert.ok(sourceCounts.guest_requests > 0 && sourceCounts.directory_preferences > 0,
  "Les demandes et préférences synthétiques doivent figurer dans l’archive complète.");
// Restore the complete archive once. Each mutation gets its own isolated
// copy of that verified database. The operator checker still performs a
// full restore from each resulting dump into a fresh database.
function checkCopies(template) {
  const restored = evidence(template);
  assert.ok(complete(restored), "La base restaurée doit contenir les données et conserver les droits attendus.");
  assert.ok(Object.keys(original).every(key => restored[key] === original[key]),
    "La base restaurée ne correspond pas aux parcours synthétiques enregistrés.");

  // Negative control: a valid archive that intentionally omits publications.
  // It must still restore successfully, but fail the semantic completion gate.
  execute("pg_dump", [...postgres, "--dbname=qmaps", "--format=custom",
    "--exclude-table-data=public.business_content", "--file=" + partial]);
  let partialRejected = false;
  try {
    docker(["exec", dbContainer, "sh", "/opt/qmaps/server/db/verify-backup.sh", partial]);
  } catch (error) {
    partialRejected = error.status === 1 &&
      /^Restored business row counts differ from the source snapshot$/m.test(error.stderr ?? "");
  }
  assert.ok(partialRejected, "Le vérificateur doit refuser une archive dont les décomptes métier diffèrent de la source.");
  const incomplete = restore(partial, "qmaps_ci_restore_partial_" + suffix);
  assert.ok(incomplete.publicPosts === 0 && incomplete.postFingerprint === "" && !complete(incomplete),
    "La recette doit détecter une archive SQL valide dont il manque les publications.");
  assert.ok(Object.keys(original).filter(key => key !== "publicPosts" && key !== "postFingerprint")
    .every(key => incomplete[key] === original[key]), "Le témoin négatif ne doit perdre que les publications.");

  for (const table of ["guest_requests", "qmaps_directory_preferences"]) {
    execute("pg_dump", [...postgres, "--dbname=qmaps", "--format=custom",
      "--exclude-table-data=public." + table, "--file=" + partial]);
    assert.throws(() => docker(["exec", dbContainer, "sh", "/opt/qmaps/server/db/verify-backup.sh", partial]),
      error => error.status === 1 && /^Restored business row counts differ from the source snapshot$/m.test(error.stderr ?? ""),
      `Le vérificateur doit refuser une archive sans les données de ${table}.`);
  }

  // Keep row counts unchanged. A visit can change even when every stored
  // preference is identical (listing metadata, eligibility or viewer block).
  const changePreference = assignment => `UPDATE public.qmaps_directory_preferences SET ${assignment}
    WHERE (user_id, business_id) IN (
      SELECT user_id, business_id FROM public.qmaps_directory_preferences
      WHERE dismissed AND viewed_at IS NOT NULL
      ORDER BY user_id, business_id LIMIT 1
    ) RETURNING 1`;
  for (const [field, change] of [
    ["dismissal", changePreference("dismissed = false")],
    ["visit", changePreference("viewed_at = viewed_at + interval '1 microsecond'")],
    ["city", `UPDATE public.businesses SET city = 'Laval'
      WHERE name = 'Historique fictif 26'
        AND city = 'QMAPS QA History Visibility' RETURNING id`],
    ["category", `UPDATE public.business_categories bc
      SET category_id = (SELECT id FROM public.categories WHERE is_active AND id <> bc.category_id ORDER BY id LIMIT 1)
      WHERE business_id = (SELECT id FROM public.businesses WHERE name = 'Historique fictif 26'
        AND city = 'QMAPS QA History Visibility')
      RETURNING business_id`],
    ["verified", `UPDATE public.businesses SET name = 'Nom modifié de la fiche importée'
      WHERE name = 'Historique fictif 27' AND id IN (SELECT business_id FROM public.qmaps_verified_restaurant_categories)
      RETURNING id`],
    ["block", `UPDATE qmaps_private.publisher_blocks SET viewer = publisher, publisher = viewer
      WHERE publisher = (SELECT owner_user_id FROM public.businesses WHERE name = 'Historique fictif 14'
        AND city = 'QMAPS QA History Visibility')
      RETURNING id`],
  ]) {
    withDatabase(template, "qmaps_ci_pref_" + field + "_" + suffix, database => {
      const changed = execute("psql", [...postgres, "-XqAt", "--set=ON_ERROR_STOP=1", "-d", database], `
        WITH changed AS (${change}) SELECT count(*) FROM changed;
      `).trim();
      assert.equal(changed, "1", `Une seule ligne de recette doit changer (${field}).`);
      execute("pg_dump", [...postgres, "--dbname=" + database, "--format=custom", "--file=" + stale]);
    });
    const digest = execute("sha256sum", [stale]).split(/\s+/)[0];
    assert.throws(() => docker(["exec", dbContainer, "sh", checker, stale, digest]),
      error => error.status === 1 && /^Restored directory preferences differ from the source snapshot$/m.test(error.stderr ?? ""),
      `Le vérificateur doit détecter un changement de l’historique à décompte constant (${field}).`);
  }

  // Change one value per archive so a correctly compared field cannot
  // mask an omitted one. The transfer fixtures come from authenticated routing.
  const fixtureClaim = `SELECT c.id, c.business_id, c.user_id, c.reviewed_by
    FROM public.business_claim_requests c JOIN public.businesses b ON b.id = c.business_id
    JOIN qmaps_private.accounts a ON a.user_id = c.user_id
    WHERE b.is_active AND b.is_claimed AND b.owner_user_id = c.user_id
      AND c.status = 'approved' AND c.reviewed_at IS NOT NULL
      AND b.name ~ '^Commerce QMAPS de recette [0-9a-f]{12} — vérifiée$'
      AND a.handle ~ '^qa-applicant-[0-9a-f]{12}$'`;
  // live.mjs creates a keyed listing. Neither ownership nor row counts
  // can establish that the same request still returns its original receipt.
  const creation = "qmaps_private.place_creation_requests";
  const creationKey = `(user_id, request_id) = (SELECT user_id, request_id FROM ${creation}
    WHERE place_id IS NOT NULL AND name = 'Commerce natif de recette'
      AND user_id <> (SELECT user_id FROM fixture_claim) ORDER BY user_id, request_id LIMIT 1)`;
  const creationChanges = {
    user_id: "(SELECT user_id FROM fixture_claim)",
    request_id: "gen_random_uuid()",
    place_id: "NULL",
    payload_hash: "translate(payload_hash, '0123456789abcdef', '123456789abcdef0')",
    name: "name || ' modifié'",
    city: "city || ' modifiée'",
  };
  const editorChanges = {
    phone: "phone = '+1 514 555 0142'",
    website: "website = 'https://exemple.invalid/recette'",
    hours: "hours = 'Lundi 09:00–17:00'",
    hours_json: `hours_json = '{"monday":{"closed":false,"blocks":[{"open":"09:00","close":"17:00"}]}}'`,
    special_hours: `special_hours = '{"2027-01-01":{"closed":true,"blocks":[]}}'`,
    founding_year: "founding_year = 1994",
    business_history: "business_history = 'Historique synthétique de recette'",
    amenities: "amenities = ARRAY['Wheelchair Accessible']",
    boolean: `attributes = attributes || '{"boolean":{"Offers Takeout":true}}'::jsonb`,
    single: `attributes = attributes || '{"single":{"wifi":"Free"}}'::jsonb`,
    multi: `attributes = attributes || '{"multi":{"accepted_cards":["Credit"]}}'::jsonb`,
    payment_methods: "payment_methods = ARRAY['Débit']",
    languages: "languages = ARRAY['Français']",
    accessibility: "accessibility = ARRAY['Toilettes accessibles']",
  };
  // The authenticated owner journey leaves a reply on the second page.
  // Change just one field per copy, keeping the review count unchanged.
  const repliedReview = "r.body = 'Avis de recette 101' AND r.owner_reply IS NOT NULL AND r.owner_replied_at IS NOT NULL";
  const reviewChanges = {
    text: "body = body || ' modifié'",
    rating: "rating = 3",
    time: "created_at = created_at + interval '1 microsecond'",
    moderation: "moderation_status = 'hidden'",
    response: "owner_reply = 'Autre réponse'",
    replied: "owner_replied_at = owner_replied_at + interval '1 microsecond'",
  };
  const menuItem = "id = 'f3000000-0000-4000-8000-000000000025'";
  // An UPDATE would also advance updated_at. Reinsert the draft on a
  // disposable copy to test price and microsecond revision independently.
  const restoreDraft = (price, revision) => `
    WITH prior AS (DELETE FROM public.business_menu_items WHERE ${menuItem} RETURNING *)
    INSERT INTO public.business_menu_items
      (id,business_id,name,description,category,price_cents,currency,photo_url,is_available,sort_order,created_at,updated_at)
    SELECT id,business_id,name,description,category,${price},currency,photo_url,is_available,sort_order,created_at,${revision}
    FROM prior RETURNING id`;
  // The listing fixtures in claims.sql include a public feed, a published
  // action and a different listing's draft. Keep content row counts unchanged.
  const contentChanges = [
    ["post_title", "0021", "title = 'Autre actualité'"],
    ["post_body", "0021", "body = body || ' (recette)'"],
    ["post_link", "0021", "link_url = NULL"],
    ["post_order", "0021", "created_at = created_at - interval '1 day'"],
    ["action_link", "0023", "link_url = 'https://example.invalid/autre'"],
    ["action_draft", "0024", "is_published = true"],
    ["action_body", "0024", "body = body || ' (recette)'"],
  ];
  for (const [state, change] of [
    // The authenticated transfer leaves the successor's selected cover.
    ["cover_missing", `DELETE FROM qmaps_private.gallery_covers
      WHERE business_id = (SELECT business_id FROM qmaps_private.gallery_covers ORDER BY business_id LIMIT 1)
      RETURNING photo_id`],
    ["cover_image", `UPDATE qmaps_private.media SET data = data || decode('00','hex')
      WHERE id = (SELECT photo_id FROM qmaps_private.gallery_covers ORDER BY business_id LIMIT 1)
      RETURNING id`],
    ["review_count", `UPDATE public.businesses SET reviews_count = coalesce(reviews_count,0) + 1
      WHERE id = (SELECT business_id FROM fixture_claim) RETURNING id`],
    ["menu_missing", `DELETE FROM public.business_menu_items WHERE ${menuItem} RETURNING id`],
    ...contentChanges.map(([field, id, assignment]) => [
      field, `UPDATE public.business_content SET ${assignment} WHERE id = 'f3000000-0000-4000-8000-00000000${id}' RETURNING id`,
    ]),
    ...Object.entries(reviewChanges).map(([field, assignment]) => [
      "review_" + field, `UPDATE public.reviews r SET ${assignment} WHERE ${repliedReview} RETURNING id`,
    ]),
    ["blocked_author", `INSERT INTO qmaps_private.publisher_blocks (viewer, publisher, label)
      SELECT b.owner_user_id, r.user_id, 'Auteur de recette'
      FROM public.reviews r JOIN public.businesses b ON b.id = r.business_id
      WHERE ${repliedReview} RETURNING id`],
    ...Object.entries(editorChanges).map(([field, assignment]) => [
      "editor_" + field, `UPDATE public.businesses SET ${assignment}
        WHERE id = (SELECT business_id FROM fixture_claim) RETURNING id`,
    ]),
    ["creation_missing", `DELETE FROM ${creation} WHERE ${creationKey} RETURNING request_id`],
    ...Object.entries(creationChanges).map(([field, value]) => [
      "creation_" + field, `UPDATE ${creation} SET ${field} = ${value} WHERE ${creationKey} RETURNING request_id`,
    ]),
    ["reviewer_block", `INSERT INTO qmaps_private.publisher_blocks (viewer, publisher, label)
      SELECT reviewed_by, user_id, 'Lecture de recette' FROM fixture_claim RETURNING id`],
    ["transfer_queue", `UPDATE public.business_owner_transfer_requests SET created_at = created_at + interval '1 microsecond'
      WHERE id = (SELECT id FROM public.business_owner_transfer_requests
        WHERE status = 'pending' ORDER BY id LIMIT 1) RETURNING id`],
    ["transfer_request", `UPDATE qmaps_private.owner_transfer_initiations SET request_id = gen_random_uuid()
      WHERE transfer_id = (SELECT transfer_id FROM qmaps_private.owner_transfer_initiations
        ORDER BY transfer_id LIMIT 1) RETURNING transfer_id`],
    ["transfer_decision", `UPDATE qmaps_private.owner_transfer_decisions SET decided_at = decided_at + interval '1 microsecond'
      WHERE transfer_id = (SELECT transfer_id FROM qmaps_private.owner_transfer_decisions
        ORDER BY transfer_id LIMIT 1) RETURNING transfer_id`],
    ["transfer_missing", `DELETE FROM qmaps_private.owner_transfer_decisions
      WHERE transfer_id = (SELECT transfer_id FROM qmaps_private.owner_transfer_decisions
        ORDER BY transfer_id LIMIT 1) RETURNING transfer_id`],
    // Use the active waitlist left by the routing test. Each archive
    // changes one option or advances one request without changing counts.
    ...["reservations", "waitlist"].map(field => ["service_" + field,
      `UPDATE public.guest_services SET ${field} = NOT ${field}
       WHERE business_id = (SELECT business_id FROM public.guest_requests
         WHERE kind = 'waitlist' AND status = 'pending' ORDER BY id LIMIT 1)
       RETURNING business_id`]),
    ["guest_status", `UPDATE public.guest_requests SET status = 'accepted'
      WHERE id = (SELECT id FROM public.guest_requests
        WHERE kind = 'waitlist' AND status = 'pending' ORDER BY id LIMIT 1)
      RETURNING id`],
    ["direct_owner", `UPDATE public.businesses b SET owner_user_id = (SELECT reviewed_by FROM fixture_claim)
      WHERE b.name = 'Fiche QMAPS de recette' AND b.is_active AND NOT b.is_claimed
        AND b.owner_user_id <> (SELECT reviewed_by FROM fixture_claim)
        AND NOT EXISTS (SELECT 1 FROM public.business_claim_requests c WHERE c.business_id = b.id)
      RETURNING b.id`],
    ["decision", `UPDATE public.business_claim_requests SET reviewed_at = reviewed_at + interval '1 microsecond'
      WHERE id = (SELECT id FROM fixture_claim) RETURNING id`],
    ["owner_disabled", `UPDATE auth.users SET deleted_at = now()
      WHERE id = (SELECT user_id FROM fixture_claim) AND deleted_at IS NULL RETURNING id`],
    ["owner_handle", `UPDATE qmaps_private.accounts SET handle = 'qa-renamed-' || right(handle, 12)
      WHERE user_id = (SELECT user_id FROM fixture_claim) RETURNING user_id`],
    // The occupied listing from claims.sql has a claim by a different user.
    // A new block hides its name for that applicant, without changing a visit.
    ["claim_block", `INSERT INTO qmaps_private.publisher_blocks (viewer, publisher, label)
      SELECT c.user_id, b.owner_user_id, b.name FROM public.business_claim_requests c
      JOIN public.businesses b ON b.id = c.business_id
      WHERE c.id = 'f3000000-0000-4000-8000-000000000011' AND b.is_active AND b.owner_user_id <> c.user_id
      RETURNING id`],
    ["ownership", `UPDATE public.businesses SET owner_user_id = (SELECT reviewed_by FROM fixture_claim)
      WHERE id = (SELECT business_id FROM fixture_claim) RETURNING id`],
    // The withdrawal fixture leaves this listing unassigned and available.
    ...[["status", "'hidden'"], ["name", "'Autre nom sans titulaire'"]].map(([field, value]) => [
      "unowned_" + field, `UPDATE public.businesses b SET ${field} = ${value}
        WHERE b.id = 'f3570000-0000-4000-8000-000000000001' AND b.owner_user_id IS NULL
          AND NOT b.is_claimed AND b.is_active AND b.${field} IS DISTINCT FROM ${value}
          AND EXISTS (SELECT 1 FROM public.business_claim_requests c WHERE c.business_id = b.id)
        RETURNING b.id`,
    ]),
    ["operating_status", `UPDATE public.businesses SET status = 'hidden'
      WHERE id = (SELECT business_id FROM fixture_claim) AND status <> 'hidden' RETURNING id`],
    ["operating_open", `UPDATE public.businesses SET is_open = (is_open IS NOT TRUE)
      WHERE id = (SELECT business_id FROM fixture_claim) RETURNING id`],
    ["profile_name", `UPDATE public.businesses SET name = 'Autre nom de recette'
      WHERE id = (SELECT business_id FROM fixture_claim) RETURNING id`],
    ["profile_description", `UPDATE public.businesses
      SET description = CASE WHEN description IS NULL THEN 'Profil de recette' ELSE NULL END
      WHERE id = (SELECT business_id FROM fixture_claim) RETURNING id`],
    // A stale street or a lost pin can leave every row count and the owner unchanged.
    ...["address", "city", "region", "postal_code"].map(field => [
      "location_" + field, `UPDATE public.businesses SET ${field} = coalesce(${field}, '') || 'X'
        WHERE id = (SELECT business_id FROM fixture_claim) RETURNING id`,
    ]),
    ["map_pin", `UPDATE public.businesses
      SET latitude = CASE WHEN latitude IS NULL THEN 45.476 ELSE NULL END,
          longitude = CASE WHEN latitude IS NULL THEN -75.701 ELSE NULL END
      WHERE id = (SELECT business_id FROM fixture_claim) RETURNING id`],
    // The editor also lists active choices not yet assigned to any listing.
    ["catalogue_name", `UPDATE public.categories SET name = name || ' (recette)'
      WHERE id = (SELECT c.id FROM public.categories c WHERE c.is_active
        AND NOT EXISTS (SELECT 1 FROM public.business_categories bc WHERE bc.category_id = c.id)
        ORDER BY c.id LIMIT 1) RETURNING id`],
    ["catalogue_order", `UPDATE public.categories SET sort_order = (SELECT max(sort_order) + 1 FROM public.categories)
      WHERE id = (SELECT id FROM public.categories WHERE is_active ORDER BY sort_order, name, id LIMIT 1)
      RETURNING id`],
    ["category_link", `UPDATE public.business_categories bc
      SET category_id = (SELECT c.id FROM public.categories c
        WHERE c.is_active AND c.id <> bc.category_id ORDER BY c.id LIMIT 1)
      WHERE bc.business_id = (SELECT business_id FROM fixture_claim) RETURNING bc.business_id`],
    ["category_active", `UPDATE public.categories SET is_active = false
      WHERE is_active AND id = (SELECT category_id FROM public.business_categories
        WHERE business_id = (SELECT business_id FROM fixture_claim)) RETURNING id`],
    ["terms", `UPDATE qmaps_private.accounts SET publication_terms = 'suspended'
      WHERE user_id = (SELECT user_id FROM fixture_claim)
        AND publication_terms IS NOT NULL AND publication_terms <> 'suspended'
      RETURNING user_id`],
    ["visibility", `UPDATE public.business_content SET is_published = false
      WHERE business_id = (SELECT business_id FROM fixture_claim) AND kind = 'post' AND is_published
        AND title = 'Actualité de recette — ' || left(business_id::text, 8)
        AND body = 'Première actualité publiée par le propriétaire de la fiche de recette.'
      RETURNING id`],
    ["role", `UPDATE public.user_roles r SET user_id = (SELECT user_id FROM fixture_claim)
      WHERE r.user_id = (SELECT reviewed_by FROM fixture_claim) AND r.role = 'admin'
        AND NOT EXISTS (SELECT 1 FROM public.user_roles existing
          WHERE existing.user_id = (SELECT user_id FROM fixture_claim) AND existing.role = 'admin')
      RETURNING r.id`],
  ]) {
    withDatabase(template, "qmaps_ci_restore_claim_" + state + "_" + suffix, database => {
      const changed = execute("psql", [...postgres, "-XqAt", "--set=ON_ERROR_STOP=1", "-d", database], `
        WITH fixture_claim AS (${fixtureClaim}), changed AS (${change})
        SELECT count(*) FROM changed;
      `).trim();
      assert.equal(changed, "1", `Le témoin doit modifier exactement une ligne de recette (${state}).`);
      execute("pg_dump", [...postgres, "--dbname=" + database, "--format=custom", "--file=" + stale]);
    });
    const digest = execute("sha256sum", [stale]).split(/\s+/)[0];
    assert.throws(() => docker(["exec", dbContainer, "sh", checker, stale, digest]),
      error => error.status === 1 && /^Restored claim workflow state differs from the source snapshot$/m.test(error.stderr ?? ""),
      `Le vérificateur doit refuser le témoin de revendication modifié (${state}) malgré des décomptes identiques.`);
  }

  // A separate restored copy keeps every migration name and differs by only
  // one microsecond in its first receipt. The operator checker must reject it.
  withDatabase(template, "qmaps_ci_restore_stale_" + suffix, database => {
    execute("psql", [...postgres, "-Xq", "--set=ON_ERROR_STOP=1", "-d", database, "-c", `
      UPDATE qmaps_private.schema_migrations SET applied_at=applied_at - interval '1 microsecond'
      WHERE filename=(SELECT min(filename) FROM qmaps_private.schema_migrations)
    `]);
    execute("pg_dump", [...postgres, "--dbname=" + database, "--format=custom", "--file=" + stale]);
  });
  let rejected = false;
  try {
    docker(["exec", dbContainer, "sh", "/opt/qmaps/server/db/verify-backup.sh", stale]);
  } catch (error) {
    rejected = error.status === 1 && /^Registry mismatch between source database and restored archive$/m.test(error.stderr ?? "");
  }
  assert.ok(rejected, "Le vérificateur doit refuser un reçu de migration daté différemment.");

  // A dump can have every receipt and still prevent its intended reader
  // from opening it. Isolate each change in a fresh copy of the same dump.
  // Equivalent grants on individual columns must pass. Losing a single
  // read or write must fail even when every row still matches.
  const listingColumns = `
    REVOKE SELECT ON public.businesses FROM authenticated;
    DO $$
    DECLARE columns_to_read text;
    BEGIN
      SELECT string_agg(quote_ident(attname), ',') INTO columns_to_read
        FROM pg_attribute WHERE attrelid = 'public.businesses'::regclass AND attnum > 0 AND NOT attisdropped;
      EXECUTE format('GRANT SELECT (%s) ON public.businesses TO authenticated', columns_to_read);
    END $$;`;
  const roleColumns = `
    REVOKE SELECT ON public.user_roles FROM authenticated;
    GRANT SELECT (user_id,role) ON public.user_roles TO authenticated;`;
  const receiptColumns = `
    REVOKE SELECT, INSERT ON qmaps_private.place_creation_requests FROM qmaps_gateway;
    GRANT SELECT (user_id,request_id,place_id,payload_hash,name,city),
          INSERT (user_id,request_id,place_id,payload_hash,name,city)
      ON qmaps_private.place_creation_requests TO qmaps_gateway;`;
  const preferenceColumns = `
    REVOKE SELECT, INSERT, UPDATE ON public.qmaps_directory_preferences FROM authenticated;
    GRANT SELECT (user_id,business_id,viewed_at,dismissed),
          INSERT (user_id,business_id,viewed_at,dismissed),
          UPDATE (user_id,business_id,viewed_at,dismissed)
      ON public.qmaps_directory_preferences TO authenticated;`;
  const contentColumns = `
    REVOKE SELECT ON public.business_content FROM anon, authenticated;
    GRANT SELECT (id,business_id,kind,title,body,link_url,is_published,created_at)
      ON public.business_content TO anon, authenticated;`;
  withDatabase(template, "qmaps_ci_access_equivalent_" + suffix, database => {
    execute("psql", [...postgres, "-Xq", "--set=ON_ERROR_STOP=1", "-d", database, "-c",
      listingColumns + roleColumns + preferenceColumns + contentColumns + receiptColumns + `
        ALTER TABLE public.qmaps_directory_preferences
          RENAME CONSTRAINT qmaps_directory_preferences_business_id_fkey TO restored_business_fk;
        ALTER TABLE qmaps_private.owner_transfer_initiations
          RENAME CONSTRAINT owner_transfer_initiations_transfer_id_key TO restored_transfer_key;
        ALTER TABLE public.businesses RENAME CONSTRAINT businesses_pkey TO restored_listing_key;
        ALTER TABLE public.business_claim_requests
          RENAME CONSTRAINT qmaps_claim_resolution_reason TO restored_claim_resolution;
        ALTER INDEX public.qmaps_claim_submission_key RENAME TO restored_submission_key;`]);
    execute("pg_dump", [...postgres, "--dbname=" + database, "--format=custom", "--file=" + stale]);
  });
  const equivalent = execute("sh", [checker, stale]);
  assert.match(equivalent, /^claim_workflow_restored true$/m);
  assert.match(equivalent, /^directory_preferences_restored true$/m);

  function checkWorkflowChanges(changes, expectedError, expectedStatus = 1) {
    for (const [scenario, change] of Object.entries(changes)) {
      withDatabase(template, "qmaps_ci_access_" + scenario + "_" + suffix, database => {
        execute("psql", [...postgres, "-Xq", "--set=ON_ERROR_STOP=1", "-d", database, "-c", change]);
        execute("pg_dump", [...postgres, "--dbname=" + database, "--format=custom", "--file=" + stale]);
      });
      assert.throws(() => docker(["exec", dbContainer, "sh", checker, stale]),
        error => error.status === expectedStatus && expectedError.test(error.stderr ?? ""),
        `Le vérificateur doit refuser la modification du parcours (${scenario}).`);
    }
  }

  checkWorkflowChanges({
    read: preferenceColumns + "REVOKE SELECT (viewed_at) ON public.qmaps_directory_preferences FROM authenticated",
    create: preferenceColumns + "REVOKE INSERT (business_id) ON public.qmaps_directory_preferences FROM authenticated",
    view: preferenceColumns + "REVOKE UPDATE (viewed_at) ON public.qmaps_directory_preferences FROM authenticated",
    dismiss: preferenceColumns + "REVOKE UPDATE (dismissed) ON public.qmaps_directory_preferences FROM authenticated",
    // NOT VALID preserves existing rows but applies to the next dismissal.
    dismissalCheck: `ALTER TABLE public.qmaps_directory_preferences
      ADD CONSTRAINT restored_views_only CHECK (NOT dismissed) NOT VALID`,
    missingKey: "ALTER TABLE public.qmaps_directory_preferences DROP CONSTRAINT qmaps_directory_preferences_pkey",
    deferredKey: `ALTER TABLE public.qmaps_directory_preferences
      DROP CONSTRAINT qmaps_directory_preferences_pkey, ADD PRIMARY KEY (user_id, business_id) DEFERRABLE`,
    independentIndex: `CREATE UNIQUE INDEX qa_visit_key ON public.qmaps_directory_preferences
      (business_id, user_id) INCLUDE (dismissed) WHERE NOT dismissed`,
    accountLink: "ALTER TABLE public.qmaps_directory_preferences DROP CONSTRAINT qmaps_directory_preferences_user_id_fkey",
    placeCascade: `ALTER TABLE public.qmaps_directory_preferences
      DROP CONSTRAINT qmaps_directory_preferences_business_id_fkey,
      ADD FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT`,
    rowSecurity: "ALTER TABLE public.qmaps_directory_preferences DISABLE ROW LEVEL SECURITY",
    missingPolicy: "DROP POLICY qmaps_directory_preferences_own ON public.qmaps_directory_preferences",
    dismissalPolicy: `ALTER POLICY qmaps_directory_preferences_own ON public.qmaps_directory_preferences
      WITH CHECK (user_id = auth.uid() AND NOT dismissed)`,
    categoryPolicy: 'DROP POLICY "Categories readable by everyone" ON public.categories',
    linkPolicy: 'DROP POLICY "Visible business categories only" ON public.business_categories',
    overlayPolicy: 'DROP POLICY "Read only current eligible restaurant overlays" ON public.qmaps_verified_restaurant_categories',
    categoryInvoker: "ALTER VIEW public.qmaps_effective_directory_categories RESET (security_invoker)",
    categoryView: `CREATE OR REPLACE VIEW public.qmaps_effective_directory_categories WITH (security_invoker=true)
      AS SELECT business_id, category_id FROM public.business_categories WHERE false`,
    categories: "REVOKE SELECT ON public.categories FROM authenticated",
    links: "REVOKE SELECT ON public.business_categories FROM authenticated",
    effective: "REVOKE SELECT ON public.qmaps_effective_directory_categories FROM authenticated",
    verified: "REVOKE SELECT (category_id) ON public.qmaps_verified_restaurant_categories FROM authenticated",
    publicRead: "GRANT SELECT (business_id) ON public.qmaps_directory_preferences TO anon",
    directRead: "GRANT SELECT (viewed_at) ON public.qmaps_directory_preferences TO qmaps_gateway",
  }, /^Restored directory preferences differ from the source snapshot$/m);

  // The restored ledger still records 074/075. ON_ERROR_STOP returns 3
  // when a required trigger is absent or cannot fire on normal writes.
  checkWorkflowChanges({
    coverClear: "DROP TRIGGER qmaps_clear_transferred_cover ON public.businesses",
    coverCheck: "ALTER TABLE qmaps_private.gallery_covers DISABLE TRIGGER qmaps_check_cover_owner",
    reviewCheck: "ALTER TABLE public.reviews ENABLE REPLICA TRIGGER qmaps_check_review_attribution",
  }, /Missing or inactive ownership trigger/, 3);

  // Retain the migration receipts, owners and grants while restoring older functions.
  function oldRoutine(file, name) {
    const migration = readFileSync(new URL("../db/upgrades/" + file, import.meta.url), "utf8");
    const definition = migration.match(new RegExp(
      String.raw`^create (?:or replace )?function public\.${name}\([\s\S]*?\bas (\$\w*\$)[\s\S]*?^\1;`, "im",
    ));
    assert.ok(definition, `Fonction ${name} absente de ${file}`);
    return definition[0].replace(/^create function/i, "create or replace function");
  }
  checkWorkflowChanges({
    // Both listings are unclaimed. The data restore succeeds, but assigning
    // an owner (or a second listing to that owner) would fail afterwards.
    listingCheck: `ALTER TABLE public.businesses
      ADD CONSTRAINT restored_unowned CHECK (owner_user_id IS NULL) NOT VALID`,
    listingOwnerKey: `CREATE UNIQUE INDEX restored_single_owner ON public.businesses (owner_user_id)
      WHERE id IN ('f3570000-0000-4000-8000-000000000001','f3570000-0000-4000-8000-000000000002')`,
    // Simulate the pre-041 rule on a database that already has withdrawals.
    // Retain its name so a comparison of names alone cannot pass.
    oldResolution: `ALTER TABLE public.business_claim_requests
      DROP CONSTRAINT qmaps_claim_resolution_reason,
      ADD CONSTRAINT qmaps_claim_resolution_reason CHECK (
        resolution_reason IS NULL OR (resolution_reason='superseded' AND status='rejected'
          AND reviewed_by IS NULL AND reviewed_at IS NULL AND admin_note IS NULL)
      ) NOT VALID`,
    missingRejectionCheck: `ALTER TABLE public.business_claim_requests
      DROP CONSTRAINT qmaps_applicant_claim_rejection_code`,
    transferStatus: `ALTER TABLE qmaps_private.owner_transfer_decisions
      DROP CONSTRAINT owner_transfer_decisions_status_check`,
    submissionPredicate: `DROP INDEX public.qmaps_claim_submission_key;
      CREATE UNIQUE INDEX qmaps_claim_submission_key ON public.business_claim_requests (business_id, user_id, submission_id)
        WHERE submission_id IS NOT NULL AND status = 'pending'`,
    transferKey: `ALTER TABLE qmaps_private.owner_transfer_initiations
      DROP CONSTRAINT owner_transfer_initiations_transfer_id_key`,
    transferLink: `ALTER TABLE qmaps_private.owner_transfer_initiations
      DROP CONSTRAINT owner_transfer_initiations_transfer_id_fkey`,
    attributionGrant: "GRANT EXECUTE ON FUNCTION qmaps_private.check_review_attribution() TO service_role",
    coverRoutine: "ALTER FUNCTION qmaps_private.check_cover_owner() RESET search_path",
    coverWrite: "REVOKE UPDATE ON qmaps_private.gallery_covers FROM qmaps_gateway",
    reviewPredicate: `DROP TRIGGER qmaps_check_review_attribution ON public.reviews;
      CREATE TRIGGER qmaps_check_review_attribution BEFORE INSERT ON public.reviews
      FOR EACH ROW EXECUTE FUNCTION qmaps_private.check_review_attribution()`,
    menuPrice: restoreDraft("price_cents + 1", "updated_at"),
    menuRevision: restoreDraft("price_cents", "updated_at + interval '1 microsecond'"),
    roleRead: roleColumns + "REVOKE SELECT (role) ON public.user_roles FROM authenticated",
    rolePolicy: 'DROP POLICY "Users can read own roles" ON public.user_roles',
    roleDefinition: "ALTER FUNCTION public.has_role(uuid,public.app_role) VOLATILE",
    menuDefinition: "ALTER FUNCTION public.qmaps_list_owned_menu(uuid,integer,uuid) VOLATILE",
    oldReply: oldRoutine("001-reviews.sql", "qmaps_publish_owner_reply"),
    oldClaimState: oldRoutine("011-place-claim-supersession.sql", "qmaps_place_claim_state"),
    oldKeyedSubmission: oldRoutine("013-place-claim-submission-key.sql", "qmaps_submit_place_claim_with_receipt"),
    oldApprovalQueue: oldRoutine("014-claim-approval-availability.sql", "qmaps_pending_place_claims_with_availability"),
    oldClaimHistory: oldRoutine("018-own-place-claim-history.sql", "qmaps_own_place_claim_history"),
    oldSubmission: oldRoutine("019-legacy-claim-retry-content.sql", "qmaps_submit_place_claim"),
    oldDecision: oldRoutine("041-applicant-claim-withdrawal.sql", "qmaps_decide_place_claim"),
    oldClaimReceipt: oldRoutine("055-current-claim-attribution.sql", "qmaps_read_place_claim_decision"),
    oldPostEdit: oldRoutine("034-owner-post-edit.sql", "qmaps_edit_owned_post_content_guarded"),
    oldAction: oldRoutine("040-owner-storefront-action.sql", "qmaps_set_owned_storefront_action"),
    oldAddress: oldRoutine("060-owner-address-nonbreaking-spaces.sql", "qmaps_edit_owned_place_address_guarded"),
    oldProfile: oldRoutine("010-owner-place-profile-revision.sql", "qmaps_edit_owned_place_profile_guarded"),
    oldCategories: oldRoutine("025-owner-place-categories.sql", "qmaps_set_owned_place_categories_guarded"),
    oldHours: oldRoutine("026-owner-place-hours.sql", "qmaps_set_owned_place_hours_guarded"),
    amenitiesConfig: "ALTER FUNCTION public.qmaps_set_owned_place_amenities_guarded(uuid,jsonb,text[],jsonb,jsonb,text[]) RESET search_path",
    attributesConfig: "ALTER FUNCTION public.qmaps_set_owned_place_attributes_guarded(uuid,text[],text[],text[],text[],text[],text[]) RESET search_path",
    textSetConfig: "ALTER FUNCTION public.qmaps_text_set(text[]) RESET search_path",
    publicFeed: contentColumns + "REVOKE SELECT (created_at) ON public.business_content FROM anon",
    memberAction: contentColumns + "REVOKE SELECT (link_url) ON public.business_content FROM authenticated",
    postInsert: "REVOKE INSERT (id) ON public.business_content FROM authenticated",
    claimReviewQueue: "ALTER FUNCTION public.qmaps_reviewable_place_claims(uuid) RESET search_path",
    reviewedClaim: "ALTER FUNCTION public.qmaps_decide_reviewed_place_claim(uuid,text,text,text) RESET search_path",
    transferVersion: "ALTER FUNCTION public.qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean) RESET search_path",
    transferReview: "ALTER FUNCTION public.qmaps_decide_reviewed_owner_transfer(uuid,uuid,uuid,uuid,text,text,text) RESET search_path",
    transferCreation: "ALTER FUNCTION public.qmaps_create_owner_transfer_initiation(uuid,uuid,uuid,uuid,text) RESET search_path",
    transferCreationReceipt: "ALTER FUNCTION public.qmaps_read_owner_transfer_initiation(uuid) RESET search_path",
    transferDecisionReceipt: "ALTER FUNCTION public.qmaps_read_owner_transfer_decision(uuid) RESET search_path",
    replyConfig: "ALTER FUNCTION public.qmaps_publish_owner_reply(uuid,uuid,text) RESET search_path",
    listingPolicy: 'DROP POLICY "Businesses readable by everyone" ON public.businesses',
    ownerPolicy: `ALTER POLICY "Businesses readable by everyone" ON public.businesses
      USING (is_active = true AND auth.uid() IS DISTINCT FROM owner_user_id)`,
    reviewPolicy: 'ALTER POLICY "Reviews readable by everyone" ON public.reviews USING (false)',
    contentPolicy: 'ALTER POLICY "visible_content" ON public.business_content USING (false)',
    reviewRead: "REVOKE SELECT (owner_replied_at) ON public.reviews FROM authenticated",
    creation: "REVOKE INSERT (owner_user_id) ON public.businesses FROM authenticated",
    creationRead: receiptColumns + "REVOKE SELECT (payload_hash) ON qmaps_private.place_creation_requests FROM qmaps_gateway",
    creationWrite: receiptColumns + "REVOKE INSERT (request_id) ON qmaps_private.place_creation_requests FROM qmaps_gateway",
    owner: listingColumns + "REVOKE SELECT (owner_user_id) ON public.businesses FROM authenticated",
    listing: "REVOKE SELECT (owner_user_id) ON public.businesses FROM qmaps_gateway",
    exposure: "GRANT SELECT (price_level) ON public.businesses TO qmaps_gateway",
    submission: "REVOKE EXECUTE ON FUNCTION public.qmaps_read_place_claim_submission(uuid,uuid) FROM authenticated",
    withdrawal: "REVOKE EXECUTE ON FUNCTION public.qmaps_read_place_claim_withdrawal(uuid,uuid) FROM authenticated",
    linkedWithdrawal: "REVOKE EXECUTE ON FUNCTION public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid) FROM authenticated",
    missingLinkedWithdrawal: "DROP FUNCTION public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid)",
    decision: "REVOKE EXECUTE ON FUNCTION public.qmaps_decide_place_claim(uuid,text,boolean) FROM authenticated",
    profile: "REVOKE EXECUTE ON FUNCTION public.qmaps_edit_owned_place_profile_guarded(uuid,text,text,text,text) FROM authenticated",
    transfer: "REVOKE EXECUTE ON FUNCTION public.qmaps_pending_owner_transfers_page(timestamptz,uuid) FROM authenticated",
    viewer: "REVOKE USAGE ON SCHEMA auth FROM authenticated",
    definer: "ALTER FUNCTION public.qmaps_read_place_claim_submission(uuid,uuid) SECURITY INVOKER",
    guest: "GRANT EXECUTE ON FUNCTION public.qmaps_read_owner_transfer_initiation(uuid) TO anon",
    gateway: "GRANT EXECUTE ON FUNCTION public.qmaps_read_place_claim_submission(uuid,uuid) TO qmaps_gateway",
  }, /^Restored claim workflow state differs from the source snapshot$/m);

  // Only alter a restored disposable copy. Verify permissions without reading account fields.
  for (const role of ["anon", "authenticated"]) {
    withDatabase(template, "qmaps_ci_restore_acl_" + role + "_" + suffix, database => {
      execute("psql", [...postgres, "-Xq", "--set=ON_ERROR_STOP=1", "-d", database, "-c",
        `GRANT SELECT (user_id) ON qmaps_private.accounts TO ${role}`]);
      execute("pg_dump", [...postgres, "--dbname=" + database, "--format=custom", "--file=" + accountColumns]);
    });
    assert.throws(() => docker(["exec", dbContainer, "sh", "/opt/qmaps/server/db/verify-backup.sh", accountColumns]),
      error => error.status === 3 && /^ERROR:\s+Private account read privilege after restore$/m.test(error.stderr ?? ""),
      `Le vérificateur doit refuser un droit de lecture sur une colonne de comptes pour ${role}.`);
  }
}

try {
  restore(archive, "qmaps_ci_restore_" + suffix, checkCopies);
} finally {
  execute("rm", ["-f", partial, stale, accountColumns]);
}

console.log("QMAPS restore drill passed: ownership, public publication, private preferences and role isolation; incomplete or stale archives detected");
