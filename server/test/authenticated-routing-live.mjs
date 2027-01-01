import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { verifyAuthenticatedRouting } from "../../scripts/verify-authenticated-routing.mjs";
import { verifyDisposableRoutingStack } from "./disposable-routing-stack.mjs";
import { verifyDirectoryPreferencesVisibility } from "./directory-preferences-visibility-live.mjs";
import { verifyOwnedProfileRecovery } from "./owned-profile-recovery-live.mjs";
import { verifyLegacyProfileDescription } from "./legacy-profile-description-live.mjs";
import { verifyOwnedPlaceContact } from "./owned-place-contact-live.mjs";
import { verifyOwnedWaitlistCapabilities } from "./owned-waitlist-capabilities-live.mjs";
import { verifyOwnedPlaceAddress } from "./owned-place-address-live.mjs";
import { verifyReviewAttribution } from "./review-attribution-live.mjs";
import { verifyOwnedCategoryTransferReceipt, verifyOwnedPlaceCategories } from "./owned-place-categories-live.mjs";
import { verifyOwnedPlaceHours } from "./owned-place-hours-live.mjs";
import { verifyOwnedPlaceAmenities } from "./owned-place-amenities-live.mjs";
import { verifyOwnedPlaceAttributes } from "./owned-place-attributes-live.mjs";
import { verifyOwnedPlaceSpecialHours } from "./owned-place-special-hours-live.mjs";
import { verifyOwnedPlaceHistory } from "./owned-place-history-live.mjs";
import { verifyOwnedCollections } from "./owned-collections-live.mjs";
import { verifyBillingSubscriptionReads } from "./billing-subscription-live.mjs";
import { verifyOwnerReviewPaging } from "./owner-reviews-live.mjs";
import { verifyOwnReviewRead } from "./own-review-live.mjs";
import { verifyOwnReviewHistory } from "./own-review-history-live.mjs";
import { verifyMessagingNotifications } from "./messaging-notifications-live.mjs";
import { verifyBusinessMail } from "./business-mail-live.mjs";
import { verifyProjectRequests } from "./project-requests-live.mjs";
import { verifyPublicReviewTotals } from "./public-review-totals-live.mjs";
import { verifyOwnedPostWithdrawal } from "./owned-post-withdrawal-live.mjs";
import { verifyOwnedPostEdit } from "./owned-post-edit-live.mjs";
import { verifyOwnedStorefrontAction } from "./owned-storefront-action-live.mjs";
import { verifyOwnedMenuDraft } from "./owned-menu-draft-live.mjs";
import { verifyOwnedMenuDraftContent } from "./owned-menu-draft-content-live.mjs";
import { verifyOwnedOperatingStatus } from "./owned-operating-status-live.mjs";
import { verifyOwnedMenu } from "./owned-menu-live.mjs";
import { verifyOwnerTransfers } from "./owner-transfers-live.mjs";
import { verifyOwnerTransferInitiation } from "./owner-transfer-initiation-live.mjs";
import { verifyClaimRejectionCode } from "./claim-rejection-live.mjs";
import { verifyListingReportReceipts } from "./listing-report-receipt-live.mjs";
import { verifyPhotoReportPaging } from "./photo-report-paging-live.mjs";

const [apiContainer, dbContainer, ...extra] = process.argv.slice(2);
assert.ok(!extra.length, "Deux conteneurs de recette Docker sont requis.");
const { localApi, docker } = verifyDisposableRoutingStack(apiContainer, dbContainer);

async function setup(path, { method = "GET", token, body, status = 200, browser = false } = {}) {
  const headers = {};
  if (token && browser) headers.Cookie = "__Host-qmaps_session=" + token;
  if (token && !browser) headers.Authorization = "Bearer " + token;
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
let inheritedAttributesPlace;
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
  // Keep OBSERVER a separate customer fixture for the existing QA journey.
  created.BILLING_OWNER = await setup("/v1/accounts/register", {
    method: "POST", status: 201, body: { handle: "qa-bill-b-" + suffix, password: randomBytes(24).toString("base64url") },
  });
  const otherBillingOwner = created.BILLING_OWNER;
  await verifyPublicReviewTotals({ localApi, dbContainer, fixtureSql: (variables, sql) => docker([
    "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
    ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
  ], sql) });
  const token = created.MERCHANT.token;
  for (const merchant of [created.MERCHANT, otherBillingOwner]) {
    const { version } = await setup("/v1/me/publication-terms", { token: merchant.token });
    const terms = await setup("/v1/me/publication-terms", { method: "PUT", token: merchant.token, body: { version } });
    assert.equal(terms.accepted, true);
  }
  const waitlistPlace = await setup("/v1/places", {
    method: "POST", token, status: 201,
    body: { name: "Fiche de liste d’attente de recette", city: "Montréal", address: "Adresse de recette" },
  });
  const startSql = (application, variables) => promisify(execFile)("docker", [
    "exec", "-i", "-e", `PGAPPNAME=${application}`, dbContainer,
    "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
    ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
  ], { timeout: 25_000 });
  await verifyOwnedWaitlistCapabilities({ localApi, place: waitlistPlace, owner: created.MERCHANT, guest: created.CLIENT,
    startSql,
    fixtureSql: (sql, variables = {}) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", "place=" + waitlistPlace.id,
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  const reviewPlace = await setup("/v1/places", {
    method: "POST", token, status: 201,
    body: { name: "Fiche d’avis QMAPS de recette", city: "Montréal", address: "Adresse de recette" },
  });
  const reviewer = created.CLIENT;
  const reviewSql = sql => docker([
    "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps",
    "-v", "ON_ERROR_STOP=1", "-v", `review_place=${reviewPlace.id}`, "-v", `reviewer=${reviewer.user_id}`, "-f", "-",
  ], sql);
  const oldestReview = reviewSql(`INSERT INTO public.reviews(business_id,user_id,rating,body,created_at)
    VALUES (:'review_place',:'reviewer',4,'Avis visible hors de la page récente','2026-01-01T00:00:00Z') RETURNING id;`).trim();
  assert.match(oldestReview, /^[0-9a-f-]{36}$/i);
  reviewSql(`WITH fixture_users AS (
      INSERT INTO auth.users(id) SELECT gen_random_uuid() FROM generate_series(1,100) RETURNING id
    ) INSERT INTO public.reviews(business_id,user_id,rating,body,created_at)
    SELECT :'review_place',id,4,'Avis de recette récent',
      '2026-02-01T00:00:00Z'::timestamptz + row_number() OVER (ORDER BY id)*interval '1 second'
    FROM fixture_users;`);
  const reviewPath = `/v1/browser/places/${reviewPlace.id}/reviews`;
  const boundReviews = member => setup(`${reviewPath}?${new URLSearchParams({ account: member.user_id })}`, {
    token: member.token, browser: true,
  });
  const guest = await setup(reviewPath, { browser: true });
  const shopper = await boundReviews(reviewer);
  const observer = await boundReviews(created.OBSERVER);
  assert.equal(guest.length, 100);
  assert.ok(guest.every(row => row.id !== oldestReview && row.mine === false));
  assert.deepEqual(observer.map(row => row.id), guest.map(row => row.id));
  assert.equal(shopper.length, 100);
  assert.deepEqual(shopper.slice(0, 99).map(row => row.id), guest.slice(0, 99).map(row => row.id));
  assert.deepEqual(shopper.filter(row => row.mine === true).map(row => row.id), [oldestReview]);
  assert.equal(shopper.at(-1).id, oldestReview);
  reviewSql(`UPDATE public.reviews SET moderation_status='hidden'
    WHERE business_id=:'review_place' AND user_id=:'reviewer';`);
  const afterModeration = await boundReviews(reviewer);
  assert.deepEqual(afterModeration.map(row => row.id), guest.map(row => row.id));
  assert.ok(afterModeration.every(row => row.mine === false));
  console.log("QMAPS bounded reviews: older visible own review retained, same limit and order, hidden review excluded.");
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
  const otherPlace = await setup("/v1/places", {
    method: "POST", token: otherBillingOwner.token, status: 201,
    body: { name: "Autre fiche de facturation de recette", city: "Montréal", address: "Autre adresse de recette" },
  });
  const transferredPlace = await setup("/v1/places", {
    method: "POST", token, status: 201,
    body: { name: "Fiche transférée de recette", city: "Montréal", address: "Adresse de recette" },
  });
  await verifyOwnedPostWithdrawal({ localApi, dbContainer, owner: created.MERCHANT, observer: created.OBSERVER,
    noTermsOwner: created.CLIENT, otherListing: legacyPlace,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyOwnedPostEdit({ localApi, dbContainer, owner: created.MERCHANT, observer: created.OBSERVER,
    noTermsOwner: created.CLIENT, otherListing: legacyPlace,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyOwnedStorefrontAction({ localApi, owner: created.MERCHANT, observer: created.OBSERVER,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyOwnedMenuDraft({ localApi, owner: created.CLIENT, observer: created.OBSERVER,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyOwnedMenuDraftContent({ localApi, owner: created.CLIENT, observer: created.OBSERVER,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyOwnedOperatingStatus({ localApi, owner: created.MERCHANT, observer: created.OBSERVER,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyOwnedMenu({ localApi, owner: created.MERCHANT, observer: created.OBSERVER,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  docker([
    "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
    "-v", `first_place=${place.id}`, "-v", `first_owner=${created.MERCHANT.user_id}`,
    "-v", `second_place=${otherPlace.id}`, "-v", `second_owner=${otherBillingOwner.user_id}`,
    "-v", `transferred_place=${transferredPlace.id}`, "-f", "-",
  ], `DO $billing_grants$
      BEGIN
        IF NOT has_function_privilege('authenticated', 'public.qmaps_read_owned_place_subscription(uuid)', 'EXECUTE')
          OR has_function_privilege('anon', 'public.qmaps_read_owned_place_subscription(uuid)', 'EXECUTE')
          OR has_function_privilege('authenticated', 'qmaps_private.billing_read_subscription(uuid,uuid)', 'EXECUTE')
          OR has_function_privilege('anon', 'qmaps_private.billing_read_subscription(uuid,uuid)', 'EXECUTE')
          OR NOT has_function_privilege('qmaps_gateway', 'qmaps_private.billing_read_subscription(uuid,uuid)', 'EXECUTE')
          OR has_any_column_privilege('authenticated', 'public.merchant_subscriptions', 'SELECT') THEN
          RAISE EXCEPTION 'Native billing subscription read has incorrect privileges';
        END IF;
      END
      $billing_grants$;
      INSERT INTO public.merchant_subscriptions (business_id,user_id,plan,status,provider,provider_customer_id,
        provider_subscription_id,current_period_start,current_period_end,cancel_at_period_end) VALUES
      (:'first_place',:'first_owner','pro','active','stripe','cus_fixture_a','sub_fixture_a','2026-11-01T00:00:00Z','2026-12-01T00:00:00Z',true),
      (:'second_place',:'second_owner','starter','incomplete','manual','cus_fixture_b','manual_fixture_b',null,null,false),
      (:'transferred_place',:'second_owner','premium','active','stripe','cus_fixture_b','sub_fixture_old',null,null,false);`);
  await verifyBillingSubscriptionReads({ localApi, owner: created.MERCHANT, otherOwner: otherBillingOwner,
    nonOwner: created.CLIENT, first: place, second: otherPlace, empty: legacyPlace, transferred: transferredPlace });
  await verifyOwnerReviewPaging({ localApi, owner: created.MERCHANT, observer: created.OBSERVER,
    otherOwner: otherBillingOwner, place, second: legacyPlace, other: otherPlace,
    seed: (sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `first_place=${place.id}`, "-v", `second_place=${legacyPlace.id}`, "-f", "-",
    ], sql),
  });
  await verifyOwnedProfileRecovery({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    sql: statement => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-f", "-",
    ], statement),
  });
  await verifyLegacyProfileDescription({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    seedDescription: description => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`, "-v", `value=${description ?? ""}`,
      "-v", `has_value=${description !== null}`, "-f", "-",
    ], `UPDATE public.businesses SET description=CASE WHEN :'has_value'::boolean THEN :'value' ELSE NULL END
        WHERE id=:'fixture_id'::uuid;`),
  });
  await verifyOwnedPlaceContact({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    seedContact: (phone, website) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`,
      "-v", `phone=${phone}`, "-v", `website=${website}`, "-f", "-",
    ], `UPDATE public.businesses SET phone=:'phone', website=:'website'
        WHERE id=:'fixture_id'::uuid;`),
    setListingStatus: status => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`, "-v", `status=${status}`, "-f", "-",
    ], `UPDATE public.businesses SET status=:'status' WHERE id=:'fixture_id'::uuid;`),
  });
  await verifyOwnedPlaceAddress({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    seed: (columns) => {
      // Build a narrow UPDATE of only the seeded columns on the fixture row.
      const assignments = [];
      const vars = ["-v", `fixture_id=${legacyPlace.id}`];
      if ("latitude" in columns) assignments.push("latitude=:lat");
      if ("longitude" in columns) assignments.push("longitude=:lng");
      for (const field of ["address", "city", "region", "postal_code"]) {
        if (!(field in columns)) continue;
        assignments.push(`${field}=:'${field}'`);
        vars.push("-v", `${field}=${columns[field]}`);
      }
      vars.push("-v", `lat=${columns.latitude ?? "NULL"}`, "-v", `lng=${columns.longitude ?? "NULL"}`);
      return docker([
        "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
        "-v", "ON_ERROR_STOP=1", ...vars, "-f", "-",
      ], `UPDATE public.businesses SET ${assignments.join(", ")} WHERE id=:'fixture_id'::uuid;`);
    },
  });
  await verifyOwnedPlaceCategories({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    setCategoryActive: (categoryId, active) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `category_id=${categoryId}`, "-v", `active=${active}`, "-f", "-",
    ], `UPDATE public.categories SET is_active=:'active'::boolean WHERE id=:'category_id'::uuid;`),
  });
  await verifyOwnedPlaceHours({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", ...Object.entries(variables).flatMap(([key, value]) => ["-v", key + "=" + value]), "-f", "-",
    ], sql),
  });
  await verifyOwnedPlaceAmenities({
    localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    seedAttributes: (attributes) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`, "-v", `attrs=${JSON.stringify(attributes)}`, "-f", "-",
    ], `UPDATE public.businesses SET attributes=:'attrs'::jsonb WHERE id=:'fixture_id'::uuid;`),
    seedLegacyAmenities: amenities => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`, "-v", `amenities=${JSON.stringify(amenities)}`, "-f", "-",
    ], `UPDATE public.businesses SET amenities=ARRAY(SELECT jsonb_array_elements_text(:'amenities'::jsonb))
        WHERE id=:'fixture_id'::uuid;`),
    readAttributes: () => JSON.parse(docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`, "-f", "-",
    ], `SELECT coalesce(attributes,'{}'::jsonb) FROM public.businesses WHERE id=:'fixture_id'::uuid;`).trim()),
  });
  await verifyOwnedPlaceSpecialHours({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER });
  await verifyOwnedPlaceAttributes({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    seedLegacyPayment: payment => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`, "-v", `payments=${JSON.stringify(["Espèces", payment])}`, "-f", "-",
    ], `UPDATE public.businesses SET payment_methods=ARRAY(SELECT jsonb_array_elements_text(:'payments'::jsonb))
        WHERE id=:'fixture_id'::uuid;`),
  });
  inheritedAttributesPlace = legacyPlace.id;
  await verifyOwnedPlaceHistory({ localApi, place: legacyPlace, owner: created.MERCHANT, observer: created.OBSERVER,
    seedLegacyHistory: () => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `fixture_id=${legacyPlace.id}`, "-f", "-",
    ], `UPDATE public.businesses SET founding_year=9999,
          business_history='Récit hérité' || chr(1) || ' de recette'
        WHERE id=:'fixture_id'::uuid;`),
  });
  docker([
    "exec", "-i", dbContainer, "psql", "-Xq", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1", "-f", "-",
  ], readFileSync(new URL("./collections-grants.sql", import.meta.url), "utf8"));
  await verifyOwnedCollections({ localApi, owner: created.MERCHANT, observer: created.OBSERVER, itemA: place, itemB: otherPlace });
  assert.match(created.ADMIN.user_id, /^[0-9a-f-]{36}$/i);
  docker([
    "exec", dbContainer, "psql", "-X", "-U", "postgres", "-d", "qmaps",
    "-v", "owner_id=" + created.ADMIN.user_id, "-f", "/opt/qmaps/server/db/grant-owner.sql",
  ]);
  const admin = created.ADMIN;
  created.CATEGORY_SUCCESSOR = await setup("/v1/accounts/register", {
    method: "POST", status: 201, body: { handle: "qa-cat-next-" + suffix, password: randomBytes(24).toString("base64url") },
  });
  const attributionSql = (variables, sql) => docker([
    "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
    ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
  ], sql);
  await verifyOwnedCategoryTransferReceipt({ localApi, owner: otherBillingOwner, successor: created.CATEGORY_SUCCESSOR,
    admin, guest: created.CLIENT, fixtureSql: attributionSql, startSql });
  created.TRANSFER_ADMIN = await setup("/v1/accounts/register", {
    method: "POST", status: 201, body: { handle: "qa-transfer-" + suffix, password: randomBytes(24).toString("base64url") },
  });
  await verifyOwnerTransfers({ localApi, owner: created.MERCHANT, successor: created.OBSERVER,
    admin, otherAdmin: created.TRANSFER_ADMIN,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyPhotoReportPaging({ localApi, owner: created.MERCHANT, admin, otherAdmin: created.TRANSFER_ADMIN,
    reporter: created.OBSERVER,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyOwnerTransferInitiation({ localApi, owner: created.MERCHANT, successor: created.OBSERVER,
    admin, otherAdmin: created.TRANSFER_ADMIN,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  fixture.QMAPS_QA_APPROVED_CLAIM_ID = await verifyClaimRejectionCode({ localApi, applicant: created.CLIENT, unrelated: created.OBSERVER,
    admin, otherAdmin: created.TRANSFER_ADMIN,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyListingReportReceipts({ localApi, admin, otherAdmin: created.TRANSFER_ADMIN, reporter: created.CLIENT,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyOwnReviewRead({ localApi, place: reviewPlace, otherPlace: place, reviewer,
    owner: created.MERCHANT, observer: created.OBSERVER, admin, oldestReview, reviewSql,
    publicIds: guest.map(row => row.id),
  });
  created.REVIEW_HISTORY_OWNER = await setup("/v1/accounts/register", { method: "POST", status: 201,
    body: { handle: "qa-review-history-" + suffix, password: randomBytes(24).toString("base64url") } });
  await verifyOwnReviewHistory({ localApi, viewer: created.REVIEW_HISTORY_OWNER, other: created.BILLING_OWNER, emptyViewer: admin,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyMessagingNotifications({
    localApi, viewer: created.CLIENT, recipient: created.OBSERVER, outsider: created.MERCHANT,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  await verifyBusinessMail({
    localApi, owner: created.MERCHANT, customer: created.CLIENT, outsider: created.OBSERVER, place,
    fixtureSql: sql => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-f", "-",
    ], sql),
  });
  await verifyProjectRequests({
    localApi, owner: created.CLIENT, outsider: created.OBSERVER,
    fixtureSql: (variables, sql) => docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1",
      ...Object.entries(variables).flatMap(([key, value]) => ["-v", `${key}=${value}`]), "-f", "-",
    ], sql),
  });
  const path = "/v1/browser/console";
  const scopedOverview = `${path}?${new URLSearchParams({ account: admin.user_id })}`;
  const adminSession = { token: admin.token, browser: true };
  const overview = await setup(scopedOverview, adminSession);
  assert.equal(overview.api, "QMAPS");
  assert.ok([overview.places, overview.accounts, overview.media].every(Number.isSafeInteger));
  assert.deepEqual(await setup(path, adminSession), overview, "The previous admin read remains compatible");
  assert.deepEqual(await setup(path + "?account=obsolete", { ...adminSession, status: 409 }),
    { error: "Session modifiée" });
  const client = created.CLIENT;
  const clientOverview = `${path}?${new URLSearchParams({ account: client.user_id })}`;
  assert.deepEqual(await setup(clientOverview, { token: client.token, browser: true, status: 403 }),
    { error: "Accès propriétaire requis" });
  assert.deepEqual(await setup(scopedOverview, { browser: true, status: 401 }), { error: "Connexion requise" });
  console.log("Admin overview: account binding and read-only role checks verified on the disposable API.");
  await verifyReviewAttribution({ localApi, owner: created.CATEGORY_SUCCESSOR, successor: otherBillingOwner,
    admin, fixtureSql: attributionSql, startSql });
} finally {
  await Promise.all(Object.values(created).map(({ token }) =>
    setup("/v1/accounts/logout", { method: "POST", token, status: 204 })));
}

const browserPath = "/api/v1/browser/";
const origins = new Set(["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"]);
const awaitingRevocation = new Set();
let closed = 0;
async function localTransport(address, options) {
  const url = new URL(address);
  assert.ok(origins.has(url.origin) && url.pathname.startsWith(browserPath),
    "Origine ou chemin de recette inattendu.");
  const path = url.pathname.slice(4);
  const response = await fetch(localApi + path + url.search, { ...options, redirect: "error" });
  const session = `${url.origin} ${options.headers.Cookie}`;
  if (path === "/v1/browser/accounts/logout" && response.status === 204) {
    awaitingRevocation.add(session);
  }
  if (path === "/v1/browser/me" && awaitingRevocation.delete(session)) {
    assert.equal(response.status, 401, "La session fermée doit être révoquée.");
    closed += 1;
  }
  return response;
}
const log = line => console.log("[recette locale]", line);
// A shared dismissal can hide a missing or misattributed visit on another alias.
const expectedReaders = new Set([...origins].flatMap(origin =>
  [created.CLIENT, created.OBSERVER].map(viewer => origin + " " + viewer.user_id)));
const readers = { view: new Set(), dismiss: new Set() };
let preferenceAction;
await verifyAuthenticatedRouting(fixture, async (address, options) => {
  const url = new URL(address);
  const preferences = browserPath + "me/directory-preferences";
  const response = await localTransport(address, options);
  if (url.pathname === preferences + "/" + fixture.QMAPS_QA_PLACE_ID && options.method === "PUT" && response.ok) {
    preferenceAction = JSON.parse(options.body).action;
  }
  if (preferenceAction && url.pathname === preferences && options.method === "GET" && response.ok) {
    readers[preferenceAction].add(url.origin + " " + url.searchParams.get("account"));
  }
  return response;
}, log);
assert.deepEqual(readers.view, expectedReaders, "Check both readers on every alias before dismissal.");
assert.deepEqual(readers.dismiss, expectedReaders, "Check both readers on every alias after dismissal.");
assert.equal(closed, roles.length * origins.size, "Toutes les sessions de recette doivent être révoquées.");
console.log("Recette locale navigateur : quatre rôles, préférences isolées et douze sessions révoquées.");

function readOnlyTransport(address, options) {
  const path = new URL(address).pathname;
  assert.ok(options.method === "GET" || (options.method === "POST" &&
    [browserPath + "accounts/login", browserPath + "accounts/logout"].includes(path)),
  "La recette doit rester en lecture seule hors ouverture et fermeture de session.");
  return localTransport(address, options);
}

const beforeClient = closed;
await verifyAuthenticatedRouting(fixture, readOnlyTransport, log, "client");
assert.equal(closed - beforeClient, 2 * origins.size, "Les six sessions du parcours client doivent être révoquées.");
console.log("Read-only browser QA: two customers, scoped reads, unrelated account contexts refused, and six revoked sessions without fixture writes.");

const beforeOwner = closed;
await verifyAuthenticatedRouting({ ...fixture, QMAPS_QA_PLACE_ID: inheritedAttributesPlace }, readOnlyTransport, log, "owner-editor");
assert.equal(closed - beforeOwner, origins.size, "Les trois sessions propriétaire doivent être révoquées.");
console.log("Read-only owner editor QA: nine exact sections, inherited null attributes and revocation verified on all three browser aliases.");

const beforeApproval = closed;
await verifyAuthenticatedRouting(fixture, readOnlyTransport, log, "admin-approval");
assert.equal(closed - beforeApproval, origins.size, "Les trois sessions administrateur doivent être révoquées.");
console.log("Read-only admin approval QA: console, claim queue and exact approval receipt confirmed; unrelated account contexts refused on all three aliases.");

await verifyDirectoryPreferencesVisibility(localApi, ({ viewer, observer, prefix }, sql) => docker([
  "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
  "-v", "ON_ERROR_STOP=1", "-v", "viewer=" + viewer, "-v", "observer=" + observer,
  "-v", "prefix=" + prefix, "-f", "-",
], sql));
