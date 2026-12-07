import Stripe from "stripe";
import { ApiError, userFor } from "./accounts.mjs";
import { allowedBrowserOrigin } from "./browser-origin.mjs";
import { createPgStripeBillingStore } from "./stripe-billing-pg.mjs";
import { createStripeBillingHandlers } from "../supabase/functions/_shared/stripe-billing-core.mjs";

const placeRoute = /^\/v1\/places\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/billing\/(checkout|portal)$/i;
const webhookPath = "/v1/billing/stripe/webhook";
// A code-level contract shared by the private capability read and Stripe routes.
export const QMAPS_BILLING_JOURNEY = "qmaps-account-v1";
const cookieName = "__Host-qmaps_session=";

async function bytes(req, limit) {
  if (Number(req.headers["content-length"]) > limit) throw new ApiError(413, "Requête trop volumineuse");
  const chunks = [];
  let size = 0;
  // Retain the connection long enough to send a bounded-body error, then drain
  // unread bytes without buffering them. No parsed form of a webhook is signed.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new ApiError(413, "Requête trop volumineuse");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function reply(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

function contextFor(req) {
  const url = new URL(req.url, "http://localhost");
  const browser = url.pathname.startsWith("/v1/browser/");
  const path = browser ? url.pathname.replace("/v1/browser/", "/v1/") : url.pathname;
  const cookie = (req.headers.cookie || "").split(";").map(value => value.trim())
    .find(value => value.startsWith(cookieName))?.slice(cookieName.length);
  const authorization = browser ? cookie ? "Bearer " + cookie : undefined : req.headers.authorization;
  return { url, browser, path, authorization };
}

// The provider factory is dependency injection for isolated tests. Runtime
// configuration cannot redirect Stripe traffic or activate a simulated provider.
export function createStripeBillingRouter({
  pool,
  getEnv = name => process.env[name],
  createStripe = (key, options) => new Stripe(key, { ...options, maxNetworkRetries: 0 }),
}) {
  const store = createPgStripeBillingStore(pool);
  return async function route(req, res, context = contextFor(req)) {
    const { url, path, browser, authorization } = context;
    const place = placeRoute.exec(path);
    const operation = place?.[2].toLowerCase();
    const webhook = path === webhookPath;
    if (!place && !webhook) return false;

    res.setHeader("Cache-Control", "private, no-store");
    if (webhook && browser) {
      reply(res, 404, { error: "Introuvable" });
      return true;
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      reply(res, 405, { error: "Méthode non autorisée" });
      return true;
    }
    try {
      let identity;
      const authenticate = () => identity ??= (async () => {
        const userId = await userFor(pool, authorization);
        if (!userId) throw new ApiError(401, "Connexion requise");
        if (url.searchParams.has("account") && url.searchParams.get("account") !== userId)
          throw new ApiError(409, "Session modifiée");
        return { userId };
      })();

      if (!webhook) {
        if (browser && !allowedBrowserOrigin(req.headers.origin, getEnv))
          throw new ApiError(403, "Origine non autorisée");
        // Authenticate before any provider/configuration/JSON processing. The
        // only identity given to the shared core comes from this QMAPS session.
        await authenticate();
      }
      const headers = new Headers();
      for (const name of ["origin", "content-type", "stripe-signature"]) {
        if (typeof req.headers[name] === "string") headers.set(name, req.headers[name]);
      }
      let payload = await bytes(req, webhook ? 256 * 1024 : 32 * 1024);
      if (!webhook) {
        if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json")
          throw new ApiError(415, "JSON requis");
        let input;
        try { input = JSON.parse(payload.toString("utf8")); }
        catch { throw new ApiError(400, "JSON invalide"); }
        const fields = operation === "checkout" ? ["plan", "billingJourney"] : ["billingJourney"];
        if (!input || typeof input !== "object" || Array.isArray(input) ||
            Object.keys(input).some(key => !fields.includes(key)))
          throw new ApiError(400, "Facturation invalide");
        if (Object.prototype.hasOwnProperty.call(input, "billingJourney") &&
            input.billingJourney !== QMAPS_BILLING_JOURNEY)
          throw new ApiError(400, "Contrat de facturation non pris en charge");
        // New browser clients send this marker so an older strict router refuses
        // before provider work. Keep it out of the shared business input.
        const businessInput = operation === "checkout" ? { plan: input.plan } : {};
        payload = Buffer.from(JSON.stringify({ ...businessInput, business_id: place[1].toLowerCase() }));
      }
      const handlers = createStripeBillingHandlers({ getEnv, createStripe, authenticate, store,
        returnJourney: QMAPS_BILLING_JOURNEY,
        logger: {
          error: () => console.error("QMAPS Stripe operation failed"),
          warn: () => console.warn("QMAPS Stripe event ignored"),
        } });
      const request = new Request(url, { method: "POST", headers, body: payload });
      const response = await handlers[webhook ? "webhook" : operation](request);
      // The shared Edge core has its own CORS policy. Native QMAPS keeps its
      // existing same-origin browser contract and never forwards wildcard CORS.
      res.writeHead(response.status, {
        "Content-Type": response.headers.get("Content-Type") || "application/json; charset=utf-8",
      });
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      req.resume();
      if (error instanceof ApiError) reply(res, error.status, { error: error.message });
      else reply(res, 503, { error: "Facturation momentanément indisponible" });
    }
    return true;
  };
}
