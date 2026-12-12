import assert from "node:assert/strict";

// Section « horaires » de la fiche du propriétaire : hours_json structuré et
// son résumé texte, calculé par le serveur, règle du passage à minuit, version
// attendue comparée en jsonb, projection publique.
export async function verifyOwnedPlaceHours({ localApi, place, owner, observer, fixtureSql }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/hours`;
  const guardedPath = `${path}?account=${owner.user_id}`;
  async function request(endpoint, { token, method = "GET", data, status = 200 } = {}) {
    const response = await fetch(new URL(endpoint, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        Origin: "https://qmaps.ca",
        ...(token && { Cookie: `__Host-qmaps_session=${token}` }),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} hours ${endpoint} (${JSON.stringify(data) ?? "sans corps"})`);
    return response.status === 204 ? null : response.json();
  }
  const usingOwner = { token: owner.token };
  const read = () => request(guardedPath, usingOwner);
  const save = (hours_json, expected, status = 200) =>
    request(guardedPath, { ...usingOwner, method: "PUT", data: { hours_json, expected }, status });
  const day = (open, close) => ({ closed: false, blocks: [{ open, close }] });
  const closed = { closed: true, blocks: [] };
  const fullWeek = (overrides = {}) => ({
    monday: day("09:00", "17:00"), tuesday: day("09:00", "17:00"), wednesday: day("09:00", "17:00"),
    thursday: day("09:00", "17:00"), friday: day("09:00", "17:00"), saturday: closed, sunday: closed, ...overrides,
  });

  // Lecture propriétaire : rien au départ. Autre compte 404, invité 401.
  const start = await read();
  assert.equal(start.id, place.id);
  assert.equal(start.hours_json, null);
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  // Écrire une semaine ; le serveur renvoie hours_json canonisé et le résumé.
  const first = await save(fullWeek(), null);
  assert.equal(first.hours_json.monday.blocks[0].open, "09:00");
  assert.equal(first.hours_json.saturday.closed, true);
  assert.ok(first.hours.includes("Lundi: 09:00 – 17:00"), "Le résumé doit refléter la semaine");
  assert.ok(first.hours.includes("Samedi: Fermé"));
  assert.deepEqual((await read()).hours_json, first.hours_json);

  // Projection publique : hours_json et résumé reflétés.
  const detail = await request(`/v1/browser/directory/${place.id}`);
  assert.equal(detail.hours_json.monday.blocks[0].close, "17:00");
  assert.equal(detail.hours, first.hours);

  // A text-only legacy edit leaves the structured schedule intact. A stale
  // writer cannot repair it, but resaving the current week repairs the summary.
  const sql = (statement, vars = {}) => fixtureSql({ place: place.id, ...vars }, statement).trim();
  const oldSummary = "Lundi: 07:00 – 12:00";
  const specialHours = { "2026-12-25": closed };
  sql("UPDATE public.businesses SET hours=:'summary',special_hours=:'special'::jsonb WHERE id=:'place';",
    { summary: oldSummary, special: JSON.stringify(specialHours) });
  try {
    assert.deepEqual(await read(), { ...first, hours: oldSummary });
    await save(first.hours_json, null, 409);
    assert.equal((await read()).hours, oldSummary);
    assert.deepEqual(await save(first.hours_json, first.hours_json), first);
    assert.deepEqual(await read(), first);
    const repairedDetail = await request("/v1/browser/directory/" + place.id);
    assert.equal(repairedDetail.hours, first.hours);
    assert.deepEqual(repairedDetail.hours_json, first.hours_json);
    assert.deepEqual(repairedDetail.special_hours, specialHours);
  } finally {
    sql("UPDATE public.businesses SET special_hours=NULLIF(:'special'::jsonb,'null'::jsonb) WHERE id=:'place';",
      { special: JSON.stringify(detail.special_hours) });
  }

  // Deux plages (pause) et passage à minuit accepté (fermeture < ouverture).
  const withBreak = fullWeek({
    monday: { closed: false, blocks: [{ open: "09:00", close: "12:00" }, { open: "13:00", close: "17:00" }] },
    friday: { closed: false, blocks: [{ open: "18:00", close: "03:00" }] },
  });
  const second = await save(withBreak, first.hours_json);
  assert.equal(second.hours_json.monday.blocks.length, 2);
  assert.ok(second.hours.includes("18:00 – 03:00 (lendemain)"), "Le passage à minuit est noté dans le résumé");

  // Version périmée : 409 sans écraser. Mauvais contexte de compte : 409.
  await save(fullWeek(), null, 409);
  assert.deepEqual((await read()).hours_json, second.hours_json);
  await request(`${path}?account=${observer.user_id}`, { ...usingOwner, method: "PUT",
    data: { hours_json: fullWeek(), expected: second.hours_json }, status: 409 });

  // Autre compte en écriture : 404. Invité : 401.
  await request(path, { token: observer.token, method: "PUT", data: { hours_json: fullWeek(), expected: second.hours_json }, status: 404 });
  await request(path, { method: "PUT", data: { hours_json: fullWeek(), expected: second.hours_json }, status: 401 });

  // Entrées invalides : plage open===close, trois plages, heure mal formée, jour inconnu, clé en trop.
  await save(fullWeek({ monday: { closed: false, blocks: [{ open: "09:00", close: "09:00" }] } }), second.hours_json, 400);
  await save(fullWeek({ monday: { closed: false, blocks: [day("09:00", "10:00").blocks[0], { open: "11:00", close: "12:00" }, { open: "13:00", close: "14:00" }] } }), second.hours_json, 400);
  await save(fullWeek({ monday: { closed: false, blocks: [{ open: "9h", close: "17:00" }] } }), second.hours_json, 400);
  await save({ ...fullWeek(), lundi: day("09:00", "17:00") }, second.hours_json, 400);
  await request(guardedPath, { ...usingOwner, method: "PUT", data: { hours_json: fullWeek(), expected: second.hours_json, autre: 1 }, status: 400 });
  assert.deepEqual((await read()).hours_json, second.hours_json);

  // Des types incorrects ne doivent pas fermer et republier une journée ouverte.
  const rowVersion = () => sql("SELECT xmin::text FROM public.businesses WHERE id=:'place';");
  const untouched = rowVersion();
  for (const monday of [
    { ...withBreak.monday, closed: "false" },
    { ...withBreak.monday, blocks: withBreak.monday.blocks[0] },
  ]) {
    assert.deepEqual(await save({ ...withBreak, monday }, second.hours_json, 400), { error: "Heures invalides" });
  }
  assert.deepEqual(await read(), second);
  const retained = await request(`/v1/browser/directory/${place.id}`);
  assert.deepEqual({ hours_json: retained.hours_json, hours: retained.hours },
    { hours_json: second.hours_json, hours: second.hours });
  assert.equal(rowVersion(), untouched);
  console.log("Owner hours refuse malformed day fields without closing or republishing an open day.");

  // Idempotence : resoumettre la même semaine ne change rien.
  assert.deepEqual(await save(second.hours_json, second.hours_json), second);
  assert.equal(rowVersion(), untouched);

  // Tout fermer : semaine entièrement fermée, résumé « Fermé » partout.
  const allClosed = Object.fromEntries(Object.keys(fullWeek()).map(k => [k, closed]));
  const cleared = await save(allClosed, second.hours_json);
  assert.ok(Object.values(cleared.hours_json).every((d) => d.closed === true));
  assert.ok(!cleared.hours.includes("–"), "Aucune plage dans le résumé une fois tout fermé");
  console.log("Owner hours section: structured week, summary, overnight rule, guarded version and public projection verified.");
}
