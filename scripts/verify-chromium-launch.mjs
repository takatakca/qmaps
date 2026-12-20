import assert from "node:assert/strict";
import { access, readFile, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { waitFor, withLoopbackChromium } from "./chromium-loopback.mjs";

// Built-app smoke for GitHub's bundled Chrome or a local Chromium. Only the
// loopback server below is reachable from the page; all records are synthetic.
const dist = await realpath(resolve(process.argv[2] ?? "dist"));
const independent = process.argv[3] === "--independent";
const place = {
  id: "8ae6a105-84c1-4923-a547-afbb01c00150", name: "Café de recette Chromium",
  city: "Montréal", address: "123 rue de recette", description: "Fiche publique de recette.",
  latitude: null, longitude: null, avg_rating: 4.5, reviews_count: 0, price_level: 2,
  status: "open", is_open: false, amenities: [], attributes: {}, photos: [], business_categories: [],
};
const tradeCity = "Orléans";
const tradeCategory = {
  id: "99a935b8-acbc-4641-84d3-e6cf539f70a1", name: "Plombiers", slug: "plumbers",
  icon: null, parent_id: null, category_type: null, sort_order: 0,
};
const tradePlace = { ...place, id: "87996960-4f78-4557-ab56-b00caca47030", city: tradeCity, name: "Plomberie de recette Chromium" };
const listing = `/business/${place.id}?annuaire=qmaps`;
const searchReads = [];
let listingReads = 0;
let independentAccountReads = 0;
const storefront = `/api/v1/browser/places/${place.id}`;
// The merchant smoke replaces only GET responses on this loopback server.
// No account, session cookie, login, logout or review submission is needed.
const reviewReads = new Set();
let reviewFixture;
const json = (res, status, value) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
};
const mime = new Map([[".html", "text/html"], [".js", "application/javascript"], [".css", "text/css"],
  [".json", "application/json"], [".png", "image/png"], [".svg", "image/svg+xml"], [".woff2", "font/woff2"]]);

const site = createServer(async (req, res) => {
  try {
    if (!["GET", "HEAD"].includes(req.method)) return json(res, 405, { error: "Recette de lecture seulement" });
    const url = new URL(req.url, "http://127.0.0.1");
    const path = url.pathname;
    if (reviewFixture && path.startsWith("/api/")) {
      const route = path + url.search;
      reviewReads.add(route);
      const result = reviewFixture.get(route);
      if (!result) return json(res, 404, { error: "Introuvable" });
      return json(res, result.status, result.body);
    }
    if (path === "/api/v1/browser/directory/categories") return json(res, 200, { items: [tradeCategory], next: null });
    if (path === "/api/v1/browser/directory/results") {
      const params = new URLSearchParams(url.search);
      searchReads.push(params);
      const result = params.get("category") === tradeCategory.slug ? tradePlace : place;
      return json(res, 200, { items: [result], next: null });
    }
    if (path === storefront) {
      if (req.method === "GET") listingReads++;
      return json(res, 200, independent ? { ...place, claimable: true } : place);
    }
    if (path === storefront + "/photos") return json(res, 200, { photos: [], next: null });
    if (path === storefront + "/posts" || path === storefront + "/reviews") return json(res, 200, []);
    if (path === "/api/v1/browser/me") {
      if (independent) independentAccountReads++;
      return json(res, 401, { error: "Connexion requise" });
    }
    if (path.startsWith("/api/")) return json(res, 404, { error: "Introuvable" });
    const spa = ["/", "/search", "/map", `/business/${place.id}`, "/qr-code", "/profile", "/merchant", "/merchant/reviews",
      "/compte", "/compte/fermeture", "/console", "/historique"].includes(path);
    const candidate = spa ? join(dist, "index.html") : resolve(dist, "." + decodeURIComponent(path));
    if (!candidate.startsWith(dist + sep)) return json(res, 404, { error: "Introuvable" });
    const file = await realpath(candidate);
    if (!file.startsWith(dist + sep)) return json(res, 404, { error: "Introuvable" });
    const body = await readFile(file);
    res.writeHead(200, { "content-type": mime.get(extname(file)) ?? "application/octet-stream" });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (error) {
    json(res, error.code === "ENOENT" || error.code === "EISDIR" ? 404 : 500, { error: "Fichier local indisponible" });
  }
});

await access(join(dist, "index.html"));
await withLoopbackChromium(site, async ({ origin, cdp, evaluate }) => {
  const browserValue = value => JSON.stringify(value);
  const input = label => `document.querySelector(${browserValue(`input[aria-label="${label}"]`)})`;
  const click = label => evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${browserValue(label)});
    if (!button || button.disabled) return false;
    button.click(); return true;
  })()`);
  async function type(label, value) {
    assert.equal(await evaluate(`(() => { const field = ${input(label)}; if (!field) return false;
      field.focus(); field.select(); return true; })()`), true, `Input missing: ${label}`);
    await cdp.call("Input.insertText", { text: value });
  }
  const textField = "Recherche intelligente QMAPS", cityField = "Ville au Québec";
  if (independent) {
    await cdp.call("Page.enable");
    await cdp.call("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.addEventListener('error', event => {
        if (event.message) window.qmapsStartupError = event.message;
      });
    ` });
    async function checkRoute(entry, path, heading, account = true) {
      const readsBefore = independentAccountReads;
      await cdp.call("Page.navigate", { url: origin + entry });
      await waitFor("independent QMAPS route " + entry, async () => {
        const state = await evaluate(`({ path: location.pathname, heading: document.querySelector('h1')?.textContent,
          login: Boolean(document.querySelector('#q-handle')),
          error: window.qmapsStartupError, loadedClassic: performance.getEntriesByType('resource')
            .some(asset => /\\/vendor-supabase-/.test(asset.name)) })`);
        if (state?.error) throw new Error(state.error.includes("supabaseUrl is required")
          ? "Independent entry did not render: supabaseUrl is required" : "Independent entry raised a browser error");
        if (state?.path !== path || state.heading !== heading ||
          (account && (!state.login || independentAccountReads <= readsBefore))) return false;
        assert.ok(!state.loadedClassic, "Independent entry must not load the Classic client");
        return true;
      });
      if (!account) assert.equal(independentAccountReads, readsBefore);
    }
    await checkRoute("/compte", "/compte", "Mon espace QMAPS");
    await checkRoute("/console", "/console", "Console QMAPS");
    await checkRoute("/compte/fermeture", "/compte/fermeture", "Supprimer mon compte QMAPS");
    await checkRoute("/merchant/reviews", "/merchant/reviews", "Avis de mon commerce");
    await checkRoute("/merchant?tab=reviews", "/merchant/reviews", "Avis de mon commerce");
    await checkRoute("/profile", "/profile", "Page indisponible", false);
    const readsBefore = listingReads;
    await checkRoute(`/business/${place.id}`, `/business/${place.id}`, "Page indisponible", false);
    assert.equal(listingReads, readsBefore, "Unmarked listing must not trigger the QMAPS directory read");

    await cdp.call("Page.navigate", { url: origin + "/map?city=Montr%C3%A9al" });
    await waitFor("independent map bookmark retains city and view", () => evaluate(`
      location.pathname === '/search' && new URLSearchParams(location.search).get('city') === 'Montréal' &&
      new URLSearchParams(location.search).get('vue') === 'carte' && document.body.innerText.includes('1 résultat chargé')`));
    await cdp.call("Page.navigate", { url: origin + "/" });
    await waitFor("independent home opens public directory before login", () => evaluate(`
      location.pathname === '/search' && !!${input(textField)} && !document.querySelector('#q-handle') &&
      !window.qmapsStartupError && !performance.getEntriesByType('resource').some(asset => /\\/vendor-supabase-/.test(asset.name))`));
    const historyLink = "document.querySelector('nav[aria-label=\"QMAPS\"] a[href=\"/historique\"]')";
    assert.equal(await evaluate(`${historyLink}?.textContent`), "Récemment consultés");
    const historyAccountReads = independentAccountReads;
    await evaluate(`${historyLink}.click()`);
    await waitFor("independent recent directory gates private history", async () => {
      const ready = await evaluate(`location.pathname === '/historique' &&
        document.querySelector('h1')?.textContent === 'Récemment consultés' && Boolean(document.querySelector('#q-handle')) &&
        document.querySelector('meta[name="robots"]')?.content === 'noindex,follow' &&
        !window.qmapsStartupError && !performance.getEntriesByType('resource').some(asset => /\\/vendor-supabase-/.test(asset.name))`);
      return ready && independentAccountReads > historyAccountReads;
    });
    const historyBack = "document.querySelector('header a[href=\"/search\"]')";
    assert.equal(await evaluate(`${historyBack}?.textContent.trim()`), "Retour à l’annuaire");
    await evaluate(`${historyBack}.click()`);
    await waitFor("independent history returns to public search", () => evaluate(`
      location.pathname === '/search' && Boolean(${input(textField)})`));
    await type(textField, "café");
    await type(cityField, "Montreal");
    assert.equal(await click("Rechercher"), true);
    const searchParams = "?" + new URLSearchParams({ q: "café", city: "Montréal" });
    const searchPath = "/search" + searchParams;
    await waitFor("independent public search uses exact terms", () => evaluate(`
      location.pathname + location.search === ${browserValue(searchPath)} &&
      document.body.innerText.includes('1 résultat affiché pour "café" à Montréal')`));
    assert.ok(searchReads.some(params => params.get("q") === "café" && params.get("city") === "Montréal"));
    const openListing = () => evaluate(`(() => {
      const link = [...document.querySelectorAll('a')].find(node => node.getAttribute('href') === ${browserValue(listing)});
      if (!link) return false;
      link.click(); return true;
    })()`);
    assert.equal(await openListing(), true);
    await waitFor("public QMAPS listing in independent app", async () => {
      const heading = await evaluate("document.querySelector('h1')?.textContent");
      if (heading === "Page indisponible") throw new Error("The independent app routed the public QMAPS listing to Classic.");
      return heading === place.name && listingReads === readsBefore + 1;
    });
    assert.equal(await evaluate(`(() => {
      const back = [...document.querySelectorAll('a')].find(link => link.textContent.trim() === 'Retour à la recherche');
      if (back?.getAttribute('href') !== ${browserValue(searchPath)}) return false;
      back.click(); return true;
    })()`), true, "Returning from the standalone listing must preserve the exact search");
    await waitFor("original search restored", () => evaluate(`
      location.pathname + location.search === ${browserValue(searchPath)} &&
      [...document.querySelectorAll('a')].some(node => node.getAttribute('href') === ${browserValue(listing)})`));
    assert.equal(await openListing(), true);
    const claimPath = "/compte?" + new URLSearchParams({ fiche: place.id, mode: "revendication" });
    await waitFor("public listing restored from original search", () => evaluate(`
      document.querySelector('h1')?.textContent === ${browserValue(place.name)} &&
      [...document.querySelectorAll('a')].some(node => node.getAttribute('href') === ${browserValue(claimPath)})`));
    assert.equal(await evaluate(`(() => {
      const links = [...document.querySelectorAll('a')];
      const claim = links.find(link => link.textContent.trim() === 'Demander la gestion de cette fiche');
      if (claim?.getAttribute('href') !== ${browserValue(claimPath)}) return false;
      claim.click();
      return true;
    })()`), true, "The claim must keep the exact listing");
    await waitFor("QMAPS claim login retains the exact listing", () => evaluate(`
      location.pathname + location.search === ${JSON.stringify(claimPath)} &&
      Boolean(document.querySelector('#q-handle')) &&
      document.body.innerText.includes('pour demander la gestion de cette fiche') &&
      !performance.getEntriesByType('resource').some(asset => /\\/vendor-supabase-/.test(asset.name))`));
    assert.equal(cdp.writes(), 0, "A guest browser must not attempt a write");
    console.log("Chromium independent startup passed: guest directory and map, private history, exact public listing and search return, and claim login retain their routes without Classic.");
    return;
  }
  const query = new URLSearchParams({ q: "x".repeat(151), city: "x".repeat(121), sort: "reviews", price: "2", vue: "carte" });
  await cdp.call("Page.navigate", { url: `${origin}/search?${query}` });
  await waitFor("both length errors in rendered search", () => evaluate(`
    ${input(textField)}?.getAttribute('aria-invalid') === 'true' &&
    ${input(cityField)}?.getAttribute('aria-invalid') === 'true' &&
    document.body.innerText.includes('Corrigez la recherche ou la ville')`));
  assert.equal(searchReads.length, 0, "over-length URL must not send a directory read");

  // Exercise the real choice when this build includes the optional consent UI.
  // Older builds still run the same guest checks without a consent prompt.
  const privacyRegion = `document.querySelector(${browserValue('[aria-labelledby="privacy-consent-title"]')})`;
  const privacyState = `(() => {
    const value = JSON.parse(localStorage.getItem('qmaps:privacy-consent:v1') ?? 'null');
    return {
      choice: value ? { version: value.version, analytics: value.analytics, marketing: value.marketing } : null,
      recommendationId: localStorage.getItem('qmaps:rec:session_id') !== null,
      impressionDedupe: sessionStorage.getItem('qmaps:sponsored:impressions') !== null,
    };
  })()`;
  const consentExercised = await evaluate(`Boolean(${privacyRegion})`);
  if (consentExercised) {
    assert.deepEqual(await evaluate(privacyState),
      { choice: null, recommendationId: false, impressionDedupe: false }, "No tracking state before the guest chooses");
    assert.equal(cdp.writes(), 0, "No guest write before choosing optional consent");
    const reject = await evaluate(`(() => {
      const control = [...${privacyRegion}.querySelectorAll('button')]
        .find(node => ['Refuser les optionnels', 'Reject optional'].includes(node.textContent.trim()));
      if (!control || control.disabled) return null;
      const rect = control.getBoundingClientRect();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      return { x, y, reachable: control.contains(document.elementFromPoint(x, y)) };
    })()`);
    assert.equal(reject?.reachable, true, "Guest must be able to reject optional measurement");
    await cdp.call("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, x: reject.x, y: reject.y });
    await cdp.call("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, x: reject.x, y: reject.y });
    await waitFor("consent panel closes after optional refusal", () => evaluate(`!${privacyRegion}`));
    assert.deepEqual(await evaluate(privacyState),
      { choice: { version: 1, analytics: false, marketing: false }, recommendationId: false, impressionDedupe: false },
      "Rejecting optional measurement must persist refusal without tracking state");
  }
  await type(textField, " café ");
  await type(cityField, "Montreal");
  assert.equal(searchReads.length, 0, "typing the correction must not submit the search");
  assert.equal(await click("Rechercher"), true, "Search submit control unavailable");
  await waitFor("corrected search and retained map view", () => evaluate(`(() => {
    const params = new URLSearchParams(location.search);
    return params.get('q') === 'café' && params.get('city') === 'Montréal' && params.get('sort') === 'reviews'
      && params.get('price') === '2' && params.get('vue') === 'carte' && document.body.innerText.includes('1 résultat chargé');
  })()`));
  assert.ok(searchReads.length > 0, "corrected search did not request its result fixture");
  for (const params of searchReads) {
    assert.equal(params.get("q"), "café");
    assert.equal(params.get("city"), "Montréal");
    assert.equal(params.get("sort"), "reviews");
    assert.deepEqual(params.getAll("price"), ["2"]);
  }
  assert.equal(await click("Liste"), true, "List view control unavailable");
  const listingLink = `document.querySelector(${browserValue(`a[href="${listing}"]`)})`;
  await waitFor("canonical link to result", () => evaluate(`Boolean(${listingLink})`));
  await evaluate(`${listingLink}.click()`);
  await waitFor("public detail in built browser app", () => evaluate(`location.pathname === ${browserValue(`/business/${place.id}`)}
    && document.querySelector('h1')?.textContent === ${browserValue(place.name)}`));
  assert.ok(listingReads > 0, "the canonical listing did not request its fixture");
  const returnLink = `[...document.querySelectorAll('a')].find(node => node.textContent.trim() === 'Retour à la recherche')`;
  assert.equal(await evaluate(`(() => { const back = ${returnLink}; if (!back) return false; back.click(); return true; })()`), true);
  await waitFor("original query, city, sort and price after return", () => evaluate(`(() => {
    const params = new URLSearchParams(location.search);
    return location.pathname === '/search' && params.get('q') === 'café' && params.get('city') === 'Montréal'
      && params.get('sort') === 'reviews' && params.get('price') === '2' && Boolean(${listingLink});
  })()`));

  // Record clipboard writes in this disposable browser without touching the OS clipboard.
  await cdp.call("Page.enable");
  await cdp.call("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.qmapsRecipeCopiedLinks = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { window.qmapsRecipeCopiedLinks.push(text); },
    } });
  ` });
  const publicHome = "https://qmaps.ca/";
  const qrPage = "/qr-code?source=chromium-qr-recipe&profil=profil-prive-de-recette";
  await cdp.call("Page.navigate", { url: origin + qrPage });
  await waitFor("public QMAPS share page in built browser app", () => evaluate(`
    location.pathname + location.search === ${browserValue(qrPage)} &&
    document.querySelector('h1')?.textContent.trim() === 'Partager QMAPS'`));
  const shareControls = await evaluate(`(() => {
    const links = [...document.querySelectorAll('a')];
    return {
      qr: [...document.querySelectorAll('svg title')].map(node => node.textContent.trim()),
      open: links.find(node => node.textContent.trim() === 'Ouvrir QMAPS')?.getAttribute('href'),
      back: links.find(node => node.textContent.trim() === 'Retour au profil')?.getAttribute('href'),
      unsupported: [...document.querySelectorAll('button, a')].map(node => node.textContent.trim())
        .filter(text => /^(?:Scanner|Partager|Partager (?:le|mon|un) profil)$/i.test(text)),
      profilePitch: /envoyer votre profil|partager (?:votre|le|mon|un) profil/i.test(document.body.innerText),
      copied: window.qmapsRecipeCopiedLinks,
    };
  })()`);
  assert.ok(shareControls.qr.includes("Code QR vers l’accueil de QMAPS"), "QR must describe the public destination");
  assert.equal(shareControls.open, publicHome, "Open control must use the canonical homepage, without query data");
  assert.equal(shareControls.back, "/profile");
  assert.deepEqual(shareControls.unsupported, [], "Do not offer scanning or sharing a private profile");
  assert.equal(shareControls.profilePitch, false, "Do not advertise a private profile as publicly shareable");
  assert.deepEqual(shareControls.copied, [], "The page must not write to clipboard on entry");
  assert.equal(await click("Copier le lien"), true, "Copy control unavailable");
  await waitFor("successful clipboard confirmation", () => evaluate(`
    [...document.querySelectorAll('[role="status"]')].some(node => node.textContent.trim() === 'Lien copié.')`));
  assert.deepEqual(await evaluate("window.qmapsRecipeCopiedLinks"), [publicHome], "Copy only the canonical homepage");
  assert.equal(await evaluate(`(() => {
    const back = [...document.querySelectorAll('a')].find(node => node.textContent.trim() === 'Retour au profil');
    if (!back) return false;
    back.click(); return true;
  })()`), true, "Back to profile link unavailable");
  await waitFor("private profile stays gated for a guest", () => evaluate(`
    location.pathname === '/profile' && location.search === '' && location.hash === '' &&
    document.querySelector('h1')?.textContent.trim() === 'Connectez-vous'`));

  await cdp.call("Page.navigate", { url: origin + "/historique" });
  await waitFor("Classic recent directory retains its menu and footer", () => evaluate(`
    location.pathname === '/historique' && document.querySelector('h1')?.textContent === 'Récemment consultés' &&
    document.querySelector('header a[href="/more"]')?.textContent.trim() === 'Retour au menu' &&
    Boolean(document.querySelector('nav button[aria-label="Plus"]'))`));

  // Use the real Chromium pointer, not HTMLElement.click(), so a paint layer
  // covering the dropdown cannot give a false positive.
  await cdp.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp.call("Page.navigate", { url: `${origin}/` });
  await waitFor("homepage search fields", () => evaluate(`location.pathname === '/' && Boolean(${input(cityField)})`));
  await type(cityField, tradeCity);
  await type(textField, "plomberie");
  const suggestion = `[...(${input(textField)}?.form?.querySelectorAll('button') ?? [])]
    .find(node => node.textContent.includes(${browserValue(tradeCategory.name)}))`;
  await waitFor("visible homepage trade suggestion and completion of the entrance animation", () => evaluate(`(() => {
    const button = ${suggestion};
    const animated = button?.closest('.animate-fade-up');
    return Boolean(button?.getClientRects().length) &&
      (animated?.getAnimations().every(animation => animation.playState === 'finished') ?? true);
  })()`));
  const pointer = await evaluate(`(() => {
    const target = ${suggestion};
    target.scrollIntoView({ block: 'nearest' });
    const box = target.getBoundingClientRect();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, reachable: target.contains(hit), covering: hit?.textContent.trim() };
  })()`);
  assert.equal(pointer.reachable, true, `Homepage trade suggestion pointer is intercepted by ${pointer.covering ?? 'no visible target'}`);
  const { x, y } = pointer;
  const beforeTrade = searchReads.length;
  await cdp.call("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, x, y });
  await cdp.call("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, x, y });
  await waitFor("pointer opens the exact category with the entered city", () => evaluate(`(() => {
    const params = new URLSearchParams(location.search);
    return location.pathname === '/search' && params.get('category') === ${browserValue(tradeCategory.slug)} &&
      params.get('city') === ${browserValue(tradeCity)} && !params.get('q') &&
      document.body.innerText.includes(${browserValue(tradePlace.name)});
  })()`));
  assert.ok(searchReads.slice(beforeTrade).some(params => params.get("category") === tradeCategory.slug &&
    params.get("city") === tradeCity && !params.get("q")), "Trade click must read the directory for the suggested category and city");
  assert.equal(cdp.writes(), 0, "A guest browser must not attempt a write");
  if (consentExercised) {
    assert.equal(await evaluate(`Boolean(${privacyRegion})`), false, "Optional refusal must survive navigation");
    assert.deepEqual(await evaluate(privacyState),
      { choice: { version: 1, analytics: false, marketing: false }, recommendationId: false, impressionDedupe: false },
      "Guest discovery must not create optional tracking state after refusal");
    console.log("Chromium privacy smoke passed: real optional refusal, no tracking state before or after, guest navigation intact");
  }
  console.log("Chromium launch smoke passed: invalid search, corrected filters/map, exact public listing and return, canonical QR sharing, private profile and clickable homepage trade suggestion");

  const me = "/api/v1/browser/me";
  const owner = { id: "a41eaa8b-a792-48e1-a349-952ba07e7701", handle: "qa-merchant", roles: ["user"] };
  const account = `?account=${owner.id}`;
  const catalogue = me + "/places" + account;
  const portal = "/merchant/reviews";
  const bookmark = `/merchant?tab=reviews&fiche=${tradePlace.id}`;
  const selection = portal + "?fiche=" + place.id;
  const ok = body => ({ status: 200, body });
  const rows = Array.from({ length: 101 }, (_, i) => ({
    id: "2155ce85-5e7d-4df4-a0ea-" + String(i + 1).padStart(12, "0"),
    author: "Visiteur de recette", body: `Avis de recette nº ${i + 1}.`, rating: 4, owner_reply: null, mine: false,
  }));
  const replyFields = `document.querySelectorAll('textarea[name="reply"]').length`;
  const checkReads = () => {
    assert.deepEqual(reviewReads, new Set(reviewFixture.keys()), "Only the expected account and listing reads are allowed");
    assert.equal(cdp.writes(), 0, "Merchant review navigation must not attempt any write");
    reviewReads.clear();
  };

  reviewFixture = new Map([[me, { status: 401, body: { error: "Connexion requise" } }]]);
  await cdp.call("Page.navigate", { url: origin + bookmark });
  await waitFor("guest bookmark opens the QMAPS sign-in form without selecting a Classic listing", () => evaluate(`
    location.pathname + location.search === ${browserValue(portal)} &&
    document.querySelector("h1")?.textContent.trim() === "Avis de mon commerce" &&
    Boolean(document.querySelector("#q-handle") && document.querySelector("#q-pass"))`));
  checkReads();

  // An older independent API omits the capability. Its bounded list stays readable.
  reviewFixture = new Map([[me, ok(owner)], [catalogue, ok([tradePlace, place])]]);
  await cdp.call("Page.navigate", { url: origin + bookmark });
  const pick = `document.querySelector(${browserValue(`a[href="${selection}"]`)})`;
  await waitFor("the merchant explicitly selects a listing", () => evaluate(`
    location.pathname + location.search === ${browserValue(portal)} && Boolean(${pick})`));
  checkReads();
  reviewFixture.delete(me);
  reviewFixture.set(storefront + "/reviews" + account, ok(rows.slice(0, 100)));
  await evaluate(`${pick}.click()`);
  await waitFor("legacy reviews remain read-only in the merchant portal", () => evaluate(`
    location.pathname + location.search === ${browserValue(selection)} &&
    document.querySelector("#merchant-reviews-place")?.textContent === ${browserValue(place.name)} &&
    document.body.innerText.includes(${browserValue(rows[99].body)}) &&
    document.body.innerText.includes("La réponse aux avis est indisponible pour le moment.")`));
  assert.equal(await evaluate(replyFields), 0);
  assert.equal(await evaluate(`Boolean(document.querySelector('nav[aria-label="Pages d’avis"]'))`), false);
  checkReads();

  // Reload the same URL with explicit owner capability and traverse the 100-row boundary.
  const scoped = storefront + "/owner-reviews" + account;
  reviewFixture = new Map([
    [me, ok(owner)], [catalogue, ok([{ ...place, owner_review_paging_available: true }])],
    [me + "/publication-terms" + account, ok({ accepted: true, version: "recette" })],
    [scoped, ok({ items: rows.slice(0, 100), nextAfter: "page_2" })],
    [scoped + "&after=page_2", ok({ items: rows.slice(100), nextAfter: null })],
  ]);
  await cdp.call("Page.navigate", { url: origin + selection });
  await waitFor("first scoped review page", () => evaluate(`
    ${replyFields} === 100 && document.body.innerText.includes(${browserValue(rows[99].body)}) &&
    !document.body.innerText.includes(${browserValue(rows[100].body)})`));
  assert.equal(reviewReads.has(scoped + "&after=page_2"), false);
  await waitFor("older reviews control", () => click("Avis plus anciens"));
  await waitFor("101st review replaces the first page", () => evaluate(`
    ${replyFields} === 1 && document.body.innerText.includes(${browserValue(rows[100].body)}) &&
    !document.body.innerText.includes(${browserValue(rows[99].body)})`));
  await waitFor("newer reviews control", () => click("Avis plus récents"));
  await waitFor("return to the first scoped review page", () => evaluate(`
    ${replyFields} === 100 && document.body.innerText.includes(${browserValue(rows[0].body)}) &&
    !document.body.innerText.includes(${browserValue(rows[100].body)})`));
  checkReads();

  // An explicit owner refusal must not be mistaken for a missing capability.
  reviewFixture.delete(scoped + "&after=page_2");
  reviewFixture.set(scoped, { status: 404, body: { error: "Avis introuvables" } });
  await cdp.call("Page.navigate", { url: origin + selection });
  await waitFor("a private review refusal requires a new access check", () => evaluate(`
    document.querySelector('[role="alert"]')?.textContent === "Avis introuvables" &&
    document.body.innerText.includes("Vérifier ma connexion")`));
  assert.equal(await evaluate(replyFields), 0);
  checkReads();
  console.log("Chromium merchant reviews passed: guest bookmark, explicit listing, read-only legacy API, scoped 101st review and no fallback on refusal, without writes");
});
