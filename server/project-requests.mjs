const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const uuidValue = new RegExp("^" + uuid + "$", "i");

const insertColumns = [
  "id","user_id","category_id","title","description","city","region","postal_code",
  "latitude","longitude","budget_min","budget_max","urgency","preferred_contact_method",
];

const selectColumns = [
  ...insertColumns,
  "status","created_at","updated_at",
];

export const projectRequestsReady = [
  "COALESCE(",
  "  to_regclass('public.project_requests') IS NOT NULL",
  "  AND EXISTS (",
  "    SELECT 1 FROM pg_catalog.pg_class c",
  "    WHERE c.oid=to_regclass('public.project_requests') AND c.relrowsecurity",
  "  )",
  "  AND has_function_privilege('authenticated',to_regprocedure('public.user_serves_category(uuid,uuid)'),'EXECUTE') IS TRUE",
  "  AND NOT EXISTS (",
  "    SELECT 1 FROM unnest(ARRAY[" + selectColumns.map(x => "'" + x + "'").join(",") + "]) AS required(column_name)",
  "    WHERE has_column_privilege(",
  "      'authenticated',to_regclass('public.project_requests'),required.column_name,'SELECT'",
  "    ) IS DISTINCT FROM true",
  "  )",
  "  AND NOT EXISTS (",
  "    SELECT 1 FROM unnest(ARRAY[" + insertColumns.map(x => "'" + x + "'").join(",") + "]) AS required(column_name)",
  "    WHERE has_column_privilege(",
  "      'authenticated',to_regclass('public.project_requests'),required.column_name,'INSERT'",
  "    ) IS DISTINCT FROM true",
  "  ),",
  "  false",
  ")",
].join("\n");

const projection = [
  "id,user_id,category_id,title,description,city,region,postal_code,latitude,longitude,",
  "budget_min::float8 AS budget_min,budget_max::float8 AS budget_max,",
  "urgency,preferred_contact_method,status,created_at,updated_at",
].join("");

function requireUser(id, ApiError) {
  if (!id) throw new ApiError(401, "Connexion requise");
  return id;
}

function requireBoundAccount(params, id, ApiError) {
  const accounts = params.getAll("account");
  if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
    throw new ApiError(400, "Compte de lecture invalide");
  if (accounts[0] !== id) throw new ApiError(409, "Session modifiée");
}

function rejectUnknownParams(params, allowed, ApiError) {
  for (const key of params.keys())
    if (!allowed.has(key)) throw new ApiError(400, "Paramètres de projet invalides");
}

function cleanNullable(value, maximum, label, ApiError) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !value.isWellFormed() || value.includes("\u0000"))
    throw new ApiError(400, label + " invalide");
  const clean = value.trim();
  if (!clean) return null;
  if (Array.from(clean).length > maximum) throw new ApiError(400, label + " invalide");
  return clean;
}

function numberOrNull(value, minimum, maximum, label, ApiError) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum)
    throw new ApiError(400, label + " invalide");
  return value;
}

function createFields(data, ApiError) {
  const allowed = new Set([
    "id","categoryId","title","description","city","region","postalCode",
    "latitude","longitude","budgetMin","budgetMax","urgency","preferredContactMethod",
  ]);
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.keys(data).some(key => !allowed.has(key)) ||
      typeof data.id !== "string" || data.id.length !== 36 || !uuidValue.test(data.id) ||
      typeof data.categoryId !== "string" || data.categoryId.length !== 36 || !uuidValue.test(data.categoryId))
    throw new ApiError(400, "Projet invalide");

  if (typeof data.title !== "string" || !data.title.isWellFormed() || data.title.includes("\u0000"))
    throw new ApiError(400, "Titre invalide");
  const title = data.title.trim();
  if (!title || Array.from(title).length > 200) throw new ApiError(400, "Titre invalide");

  const description = cleanNullable(data.description, 5000, "Description", ApiError);
  const city = cleanNullable(data.city, 120, "Ville", ApiError);
  const region = cleanNullable(data.region, 120, "Région", ApiError);
  const postalCode = cleanNullable(data.postalCode, 32, "Code postal", ApiError);
  if (!city && !postalCode) throw new ApiError(400, "Localisation requise");

  const latitude = numberOrNull(data.latitude, -90, 90, "Latitude", ApiError);
  const longitude = numberOrNull(data.longitude, -180, 180, "Longitude", ApiError);
  const budgetMin = numberOrNull(data.budgetMin, 0, 1000000000, "Budget", ApiError);
  const budgetMax = numberOrNull(data.budgetMax, 0, 1000000000, "Budget", ApiError);
  if (budgetMin !== null && budgetMax !== null && budgetMin > budgetMax)
    throw new ApiError(400, "Budget invalide");

  const urgencies = new Set(["urgent","this_week","this_month","flexible"]);
  const contacts = new Set(["in_app","phone","email"]);
  const urgency = data.urgency ?? "flexible";
  const preferredContactMethod = data.preferredContactMethod ?? "in_app";
  if (!urgencies.has(urgency) || !contacts.has(preferredContactMethod))
    throw new ApiError(400, "Préférences du projet invalides");

  return {
    // Match PostgreSQL's canonical UUID text in all receipt comparisons.
    id: data.id.toLowerCase(), categoryId: data.categoryId.toLowerCase(), title, description, city, region, postalCode,
    latitude, longitude, budgetMin, budgetMax, urgency, preferredContactMethod,
  };
}

function sameValue(actual, expected) {
  return actual === expected || (actual == null && expected == null);
}

function exactReceipt(row, input, viewer) {
  return row?.id === input.id && row.user_id === viewer && row.category_id === input.categoryId &&
    row.status === "open" && row.title === input.title &&
    sameValue(row.description,input.description) && sameValue(row.city,input.city) &&
    sameValue(row.region,input.region) && sameValue(row.postal_code,input.postalCode) &&
    sameValue(row.latitude,input.latitude) && sameValue(row.longitude,input.longitude) &&
    sameValue(row.budget_min,input.budgetMin) && sameValue(row.budget_max,input.budgetMax) &&
    row.urgency === input.urgency && row.preferred_contact_method === input.preferredContactMethod;
}

async function ensureReady(db, ApiError) {
  const { rows: [row] } = await db.query("SELECT (" + projectRequestsReady + ") AS available");
  if (row?.available !== true) throw new ApiError(404, "Introuvable");
}

export async function handleProjectRequestsRoute({
  req, res, url, path, method, id, body, ApiError, reply, scoped,
}) {
  const list = path === "/v1/me/project-requests";
  const exact = new RegExp("^/v1/me/project-requests/(" + uuid + ")$", "i").exec(path);
  if (!list && !exact) return false;

  res.setHeader("Cache-Control", "private, no-store");
  const viewer = requireUser(id, ApiError);
  requireBoundAccount(url.searchParams, viewer, ApiError);
  rejectUnknownParams(url.searchParams, new Set(["account"]), ApiError);

  if (list && method === "GET") {
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query(
        "SELECT " + projection + " FROM public.project_requests WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 500",
        [viewer],
      );
    }, { readOnly: true });
    reply(res, 200, result.rows);
    return true;
  }

  if (list && method === "POST") {
    const input = createFields(await body(req, 32768), ApiError);
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      const inserted = await db.query([
        "INSERT INTO public.project_requests(",
        " id,user_id,category_id,title,description,city,region,postal_code,latitude,longitude,",
        " budget_min,budget_max,urgency,preferred_contact_method",
        ") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
        "ON CONFLICT(id) DO NOTHING RETURNING " + projection,
      ].join(" "), [
        input.id,viewer,input.categoryId,input.title,input.description,input.city,input.region,input.postalCode,
        input.latitude,input.longitude,input.budgetMin,input.budgetMax,input.urgency,input.preferredContactMethod,
      ]);
      if (inserted.rowCount === 1) {
        const [receipt] = inserted.rows;
        // An unconfirmed insert must roll back, not report failure after commit.
        if (!exactReceipt(receipt, input, viewer)) throw new ApiError(500, "Publication non confirmée");
        return receipt;
      }
      const prior = await db.query(
        "SELECT " + projection + " FROM public.project_requests WHERE id=$1 AND user_id=$2 LIMIT 2",
        [input.id,viewer],
      );
      if (prior.rowCount !== 1 || !exactReceipt(prior.rows[0], input, viewer))
        throw new ApiError(409, "Identifiant de projet déjà utilisé");
      return prior.rows[0];
    });
    reply(res, 201, result);
    return true;
  }

  if (exact && method === "GET") {
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query(
        "SELECT " + projection + " FROM public.project_requests WHERE id=$1 AND user_id=$2 LIMIT 2",
        [exact[1],viewer],
      );
    }, { readOnly: true });
    if (result.rowCount !== 1) throw new ApiError(404, "Projet introuvable");
    reply(res, 200, result.rows[0]);
    return true;
  }

  return false;
}
