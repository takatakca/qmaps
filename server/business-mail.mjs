const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const uuidValue = new RegExp("^" + uuid + "$", "i");

export const businessMailReady = [
  "COALESCE(",
  "  to_regclass('public.business_mail') IS NOT NULL",
  "  AND to_regclass('public.business_mail_threads') IS NOT NULL",
  "  AND EXISTS (",
  "    SELECT 1 FROM pg_catalog.pg_class c",
  "    WHERE c.oid=to_regclass('public.business_mail') AND c.relrowsecurity",
  "  )",
  "  AND EXISTS (",
  "    SELECT 1 FROM pg_catalog.pg_trigger t",
  "    WHERE t.tgrelid=to_regclass('public.business_mail')",
  "      AND t.tgname='business_reply' AND NOT t.tgisinternal",
  "  )",
  "  AND has_table_privilege('authenticated',to_regclass('public.business_mail'),'SELECT') IS TRUE",
  "  AND has_table_privilege('authenticated',to_regclass('public.business_mail_threads'),'SELECT') IS TRUE",
  "  AND NOT EXISTS (",
  "    SELECT 1 FROM (VALUES ('id'),('business_id'),('customer_id'),('merchant_id'),('body')) AS required(column_name)",
  "    WHERE has_column_privilege(",
  "      'authenticated',to_regclass('public.business_mail'),required.column_name,'INSERT'",
  "    ) IS DISTINCT FROM true",
  "  )",
  "  AND has_column_privilege(",
  "    'authenticated',to_regclass('public.business_mail'),'author_id','INSERT'",
  "  ) IS DISTINCT FROM true,",
  "  false",
  ")",
].join("\n");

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
    if (!allowed.has(key)) throw new ApiError(400, "Paramètres de messagerie invalides");
}

function readLimit(params, ApiError) {
  const values = params.getAll("limit");
  if (values.length > 1) throw new ApiError(400, "Limite invalide");
  if (!values.length) return 21;
  if (!/^[0-9]+$/.test(values[0])) throw new ApiError(400, "Limite invalide");
  const value = Number(values[0]);
  if (!Number.isSafeInteger(value) || value < 1 || value > 201)
    throw new ApiError(400, "Limite invalide");
  return value;
}

function oneUuid(params, key, ApiError) {
  const values = params.getAll(key);
  if (values.length !== 1 || values[0].length !== 36 || !uuidValue.test(values[0]))
    throw new ApiError(400, "Conversation commerciale invalide");
  return values[0];
}

function threadFromParams(params, ApiError) {
  const businessId = oneUuid(params, "business", ApiError);
  const merchantId = oneUuid(params, "merchant", ApiError);
  const customerId = oneUuid(params, "customer", ApiError);
  if (merchantId.toLowerCase() === customerId.toLowerCase())
    throw new ApiError(400, "Conversation commerciale invalide");
  return { businessId, merchantId, customerId };
}

function codePointLength(value) {
  return Array.from(value).length;
}

async function ensureReady(db, ApiError) {
  const { rows: [row] } = await db.query("SELECT (" + businessMailReady + ") AS available");
  if (row?.available !== true) throw new ApiError(404, "Introuvable");
}

const receiptColumns = "id,business_id,merchant_id,customer_id,author_id,body,created_at";

function sameReceipt(row, expected, viewer) {
  return row?.id === expected.id &&
    row.business_id === expected.businessId &&
    row.merchant_id === expected.merchantId &&
    row.customer_id === expected.customerId &&
    row.author_id === viewer &&
    row.body === expected.body;
}

export async function handleBusinessMailRoute({
  req, res, url, path, method, id, body, ApiError, reply, scoped,
}) {
  const threads = path === "/v1/me/business-mail/threads";
  const messages = path === "/v1/me/business-mail/messages";
  const receipt = new RegExp("^/v1/me/business-mail/messages/(" + uuid + ")$", "i").exec(path);
  if (!threads && !messages && !receipt) return false;

  res.setHeader("Cache-Control", "private, no-store");
  const viewer = requireUser(id, ApiError);
  requireBoundAccount(url.searchParams, viewer, ApiError);

  if (threads && method === "GET") {
    rejectUnknownParams(url.searchParams, new Set(["account", "business", "limit"]), ApiError);
    const limit = readLimit(url.searchParams, ApiError);
    const businesses = url.searchParams.getAll("business");
    if (businesses.length > 1) throw new ApiError(400, "Fiche de messagerie invalide");
    const businessId = businesses[0] ?? null;
    if (businessId !== null && (businessId.length !== 36 || !uuidValue.test(businessId)))
      throw new ApiError(400, "Fiche de messagerie invalide");

    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return businessId
        ? db.query([
          "SELECT business_id,merchant_id,customer_id,id,created_at,body,business_name",
          "FROM public.business_mail_threads",
          "WHERE merchant_id=$1 AND business_id=$2",
          "ORDER BY created_at DESC,id DESC LIMIT $3",
        ].join("\n"), [viewer,businessId,limit])
        : db.query([
          "SELECT business_id,merchant_id,customer_id,id,created_at,body,business_name",
          "FROM public.business_mail_threads",
          "WHERE customer_id=$1",
          "ORDER BY created_at DESC,id DESC LIMIT $2",
        ].join("\n"), [viewer,limit]);
    }, { readOnly: true });
    reply(res, 200, result.rows);
    return true;
  }

  if (messages && method === "GET") {
    rejectUnknownParams(
      url.searchParams,
      new Set(["account", "business", "merchant", "customer", "limit"]),
      ApiError,
    );
    const thread = threadFromParams(url.searchParams, ApiError);
    if (viewer !== thread.merchantId && viewer !== thread.customerId)
      throw new ApiError(404, "Conversation introuvable");
    const limit = readLimit(url.searchParams, ApiError);
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query([
        "SELECT id,body,author_id,created_at",
        "FROM public.business_mail",
        "WHERE business_id=$1 AND merchant_id=$2 AND customer_id=$3",
        "ORDER BY created_at DESC,id DESC LIMIT $4",
      ].join("\n"), [thread.businessId,thread.merchantId,thread.customerId,limit]);
    }, { readOnly: true });
    reply(res, 200, result.rows);
    return true;
  }

  if (messages && method === "POST") {
    rejectUnknownParams(url.searchParams, new Set(["account"]), ApiError);
    const data = await body(req, 16384);
    const keys = ["id","businessId","merchantId","customerId","body"];
    if (Object.keys(data).length !== keys.length || !keys.every(key => Object.hasOwn(data,key)) ||
        ![data.id,data.businessId,data.merchantId,data.customerId].every(
          value => typeof value === "string" && value.length === 36 && uuidValue.test(value)
        ) ||
        data.merchantId.toLowerCase() === data.customerId.toLowerCase() ||
        (viewer !== data.merchantId && viewer !== data.customerId) ||
        typeof data.body !== "string" || !data.body.isWellFormed() || data.body.includes("\u0000"))
      throw new ApiError(400, "Message commercial invalide");
    const content = data.body.trim();
    if (!content || codePointLength(content) > 2000)
      throw new ApiError(400, "Message commercial invalide");

    const expected = {
      id: data.id,
      businessId: data.businessId,
      merchantId: data.merchantId,
      customerId: data.customerId,
      body: content,
    };
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      const inserted = await db.query([
        "INSERT INTO public.business_mail(id,business_id,customer_id,merchant_id,body)",
        "VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING",
        "RETURNING " + receiptColumns,
      ].join("\n"), [expected.id,expected.businessId,expected.customerId,expected.merchantId,expected.body]);
      if (inserted.rowCount === 1) return inserted.rows[0];
      const prior = await db.query(
        "SELECT " + receiptColumns + " FROM public.business_mail WHERE id=$1 LIMIT 2",
        [expected.id],
      );
      if (prior.rowCount !== 1 || !sameReceipt(prior.rows[0], expected, viewer))
        throw new ApiError(409, "Identifiant de message déjà utilisé");
      return prior.rows[0];
    });
    if (!sameReceipt(result, expected, viewer))
      throw new ApiError(500, "Envoi non confirmé");
    reply(res, 201, result);
    return true;
  }

  if (receipt && method === "GET") {
    rejectUnknownParams(url.searchParams, new Set(["account"]), ApiError);
    const result = await scoped(viewer, async db => {
      await ensureReady(db, ApiError);
      return db.query([
        "SELECT " + receiptColumns + " FROM public.business_mail",
        "WHERE id=$1 AND author_id=$2 LIMIT 2",
      ].join("\n"), [receipt[1],viewer]);
    }, { readOnly: true });
    if (result.rowCount !== 1) throw new ApiError(404, "Reçu de message introuvable");
    reply(res, 200, result.rows[0]);
    return true;
  }

  return false;
}
