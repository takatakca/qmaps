import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

function bound(path, account) {
  return path + (path.includes("?") ? "&" : "?") +
    new URLSearchParams({ account: account.user_id });
}

async function request(localApi, path, {
  token, method = "GET", data, status = 200,
} = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(localApi + path, {
    method, headers,
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, status, method + " " + path);
  return status === 204 ? null : response.json();
}

export async function verifyProjectRequests({
  localApi, owner, outsider, fixtureSql,
}) {
  // Both IDs have letters that unambiguously exercise UUID canonicalization.
  const categoryId = "ac" + randomUUID().slice(2);
  const requestId = "df" + randomUUID().slice(2);
  const slug = "qa-project-" + requestId.slice(0, 8);
  fixtureSql({ category: categoryId, slug }, [
    "INSERT INTO public.categories(id,slug,name)",
    "VALUES(:'category'::uuid,:'slug','Catégorie projet de recette');",
  ].join("\n"));

  try {
    const me = await request(localApi, "/v1/me", { token: owner.token });
    assert.equal(me.project_requests_available, true);

    const payload = {
      id: requestId.toUpperCase(),
      categoryId: categoryId.toUpperCase(),
      title: "Réparer une entrée commerciale",
      description: "Projet de recette indépendant.",
      city: "Montréal",
      region: "QC",
      postalCode: null,
      latitude: null,
      longitude: null,
      budgetMin: 250,
      budgetMax: 750,
      urgency: "this_week",
      preferredContactMethod: "in_app",
    };

    const created = await request(
      localApi,
      bound("/v1/me/project-requests", owner),
      { token: owner.token, method: "POST", status: 201, data: payload },
    );
    assert.equal(created.id, requestId);
    assert.equal(created.user_id, owner.user_id);
    assert.equal(created.category_id, categoryId);
    assert.equal(created.title, payload.title);
    assert.equal(created.description, payload.description);
    assert.equal(created.city, payload.city);
    assert.equal(created.region, payload.region);
    assert.equal(created.postal_code, null);
    assert.equal(created.budget_min, 250);
    assert.equal(created.budget_max, 750);
    assert.equal(created.urgency, "this_week");
    assert.equal(created.preferred_contact_method, "in_app");
    assert.equal(created.status, "open");

    const replay = await request(
      localApi,
      bound("/v1/me/project-requests", owner),
      { token: owner.token, method: "POST", status: 201, data: payload },
    );
    assert.deepEqual(replay, created, "la même publication doit rejouer le reçu exact");
    const canonicalReplay = await request(
      localApi,
      bound("/v1/me/project-requests", owner),
      { token: owner.token, method: "POST", status: 201, data: { ...payload, id: requestId, categoryId } },
    );
    assert.deepEqual(canonicalReplay, created, "la casse des UUID ne change pas le reçu exact");

    await request(
      localApi,
      bound("/v1/me/project-requests", owner),
      {
        token: owner.token, method: "POST", status: 409,
        data: { ...payload, title: "Contenu différent" },
      },
    );

    const exact = await request(
      localApi,
      bound("/v1/me/project-requests/" + requestId, owner),
      { token: owner.token },
    );
    assert.deepEqual(exact, created);

    const list = await request(
      localApi,
      bound("/v1/me/project-requests", owner),
      { token: owner.token },
    );
    assert.ok(list.some(row => row.id === requestId && row.user_id === owner.user_id));

    await request(
      localApi,
      bound("/v1/me/project-requests/" + requestId, outsider),
      { token: outsider.token, status: 404 },
    );

    await request(
      localApi,
      "/v1/me/project-requests?account=" + encodeURIComponent(outsider.user_id),
      { token: owner.token, status: 409 },
    );

    await request(
      localApi,
      "/v1/me/project-requests?account=" + encodeURIComponent(owner.user_id),
      { status: 401 },
    );

    await request(
      localApi,
      bound("/v1/me/project-requests", owner),
      {
        token: owner.token, method: "POST", status: 400,
        data: { ...payload, id: randomUUID(), budgetMin: 900, budgetMax: 100 },
      },
    );

    await request(
      localApi,
      bound("/v1/me/project-requests", owner),
      {
        token: owner.token, method: "POST", status: 400,
        data: { ...payload, id: randomUUID(), city: null, postalCode: null },
      },
    );

    console.log("Project requests API: capability, exact create receipt, replay and account isolation verified.");
  } finally {
    fixtureSql({ project: requestId, category: categoryId }, [
      "DELETE FROM public.project_requests WHERE id=:'project'::uuid;",
      "DELETE FROM public.categories WHERE id=:'category'::uuid;",
    ].join("\n"));
  }
}
