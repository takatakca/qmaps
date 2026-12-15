import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5+sAAAAASUVORK5CYII=";

export async function verifyPhotoReportPaging({ localApi, owner, admin, otherAdmin, reporter, fixtureSql }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const queuePath = "console/photo-reports";
  const pagePath = `${queuePath}/page`;
  const bound = (path, member) => `${path}?${new URLSearchParams({ account: member.user_id })}`;
  async function send(path, { member, method = "GET", data, status = 200, browser = true } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${path}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(12_000),
      headers: {
        ...(browser && { Origin: "https://qmaps.ca" }),
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` } : { Authorization: `Bearer ${member.token}` })),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    if (path.startsWith(pagePath) || path.includes("/preview")) {
      const directives = response.headers.get("cache-control")?.split(",").map(value => value.trim()).sort();
      assert.deepEqual(directives, ["no-store", "private"], path);
    }
    return response;
  }
  const page = async (path, options) => (await send(path, options)).json();
  const createPlace = async name => (await send("places", { member: owner, method: "POST", status: 201,
    data: { name, city: "Québec", address: "Adresse de recette" } })).json();
  const visible = await createPlace("Commerce des signalements photo de recette");
  const hidden = await createPlace("Commerce masqué des signalements photo de recette");

  // Put a smaller UUID one microsecond after the boundary tie, so a cursor
  // rounded to milliseconds or an incomplete sort cannot return both rows.
  const prefix = randomUUID().slice(0, 24);
  const photoId = number => `${prefix}${String(number).padStart(12, "0")}`;
  const photoIds = [...Array.from({ length: 51 }, (_, index) => photoId(index + 100)), photoId(1)];
  const boundary = photoIds[49];
  const sql = statement => fixtureSql({
    owner: owner.user_id, reporter: reporter.user_id, second_reporter: otherAdmin.user_id,
    visible: visible.id, hidden: hidden.id, photo_ids: JSON.stringify(photoIds), first_photo: photoIds[0], png,
  }, statement);
  sql(`BEGIN;
    UPDATE public.businesses SET status='hidden', is_active=false WHERE id=:'hidden';
    WITH seed AS (
      SELECT id::uuid, ordinal
      FROM jsonb_array_elements_text(:'photo_ids'::jsonb) WITH ORDINALITY AS source(id, ordinal)
    ), media AS (
      INSERT INTO qmaps_private.media(id,business_id,user_id,mime,data)
      SELECT id, CASE WHEN ordinal=52 THEN :'hidden'::uuid ELSE :'visible'::uuid END,
        :'owner', 'image/png', decode(:'png','base64')
      FROM seed ORDER BY ordinal DESC
      RETURNING id
    )
    INSERT INTO qmaps_private.gallery_reports(photo_id,reporter_id,created_at)
    SELECT seed.id, :'reporter', CASE
      WHEN ordinal<=49 THEN timestamptz '2001-01-01T00:00:00.123455Z'
      WHEN ordinal<=51 THEN timestamptz '2001-01-01T00:00:00.123456Z'
      ELSE timestamptz '2001-01-01T00:00:00.123457Z' END
    FROM seed JOIN media USING (id);
    INSERT INTO qmaps_private.gallery_reports(photo_id,reporter_id,created_at)
    VALUES (:'first_photo', :'second_reporter', timestamptz '2001-01-01T00:00:00.123457Z');
    COMMIT;`);
  try {
    const expected = photoIds.map((id, index) => ({
      id, name: index === 51 ? "Fiche masquée" : visible.name, reports: index === 0 ? 2 : 1,
    }));
    assert.deepEqual(await page(bound(queuePath, admin), { member: admin }), expected.slice(0, 50),
      "The legacy queue keeps its 50-entry contract");
    const first = await page(bound(pagePath, admin), { member: admin });
    assert.deepEqual(Object.keys(first).sort(), ["items", "nextCursor"]);
    assert.deepEqual(first.items, expected.slice(0, 50));
    assert.equal(typeof first.nextCursor, "string");
    assert.deepEqual(JSON.parse(Buffer.from(first.nextCursor, "base64url").toString()),
      ["2001-01-01T00:00:00.123456Z", boundary]);
    assert.equal((await page(bound("console", admin), { member: admin })).photo_report_paging_available, true);
    assert.deepEqual(await page(bound(pagePath, admin), { member: admin, browser: false }), first);

    const after = new URLSearchParams({ after: first.nextCursor });
    const continuation = `${bound(pagePath, admin)}&${after}`;
    const second = { items: expected.slice(50), nextCursor: null };
    assert.deepEqual(await page(continuation, { member: admin }), second);
    assert.deepEqual(await page(`${bound(pagePath, otherAdmin)}&${after}`, { member: otherAdmin }), second);
    assert.deepEqual(await page(continuation, { status: 401 }), { error: "Connexion requise" });
    assert.deepEqual(await page(continuation, { member: otherAdmin, status: 409 }), { error: "Session modifiée" });
    assert.deepEqual(await page(`${bound(pagePath, reporter)}&${after}`, { member: reporter, status: 403 }),
      { error: "Accès propriétaire requis" });
    for (const path of [pagePath, `${pagePath}?account=invalid`, `${bound(pagePath, admin)}&account=${admin.user_id}`,
      `${bound(pagePath, admin)}&after=`, `${bound(pagePath, admin)}&after=invalid`, `${continuation}&${after}`]) {
      assert.deepEqual(Object.keys(await page(path, { member: admin, status: 400 })), ["error"]);
    }

    const preview = bound(`${queuePath}/${boundary}/preview`, admin);
    const image = await send(preview, { member: admin });
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from(png, "base64"));
    await send(bound(`${queuePath}/${boundary}/dismiss`, admin), { member: admin, method: "POST", status: 204 });
    await send(preview, { member: admin, status: 404 });
    assert.deepEqual(await page(continuation, { member: admin }), second,
      "Dismissing the last photo on page one must not change its continuation");

    const grants = JSON.parse(sql(`SELECT jsonb_build_array(
      has_table_privilege('anon','qmaps_private.gallery_reports','SELECT'),
      has_table_privilege('authenticated','qmaps_private.gallery_reports','SELECT'),
      has_table_privilege('qmaps_gateway','qmaps_private.gallery_reports','SELECT'),
      has_table_privilege('qmaps_gateway','qmaps_private.gallery_reports','UPDATE')
    );`));
    assert.deepEqual(grants, [false, false, true, false]);
    console.log("Photo report paging OK (52 photos, microsecond ties, dismissal, independent admin, private preview and grants).");
  } finally {
    sql(`DELETE FROM qmaps_private.media WHERE id IN (
      SELECT id::uuid FROM jsonb_array_elements_text(:'photo_ids'::jsonb) AS ids(id)
    );`);
  }
}
