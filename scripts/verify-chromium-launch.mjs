import assert from "node:assert/strict";
import { access, readFile, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { waitFor, withLoopbackChromium } from "./chromium-loopback.mjs";

// Built-app smoke for GitHub's bundled Chrome or a local Chromium. Only the
// loopback server below is reachable from the page; all records are synthetic.
const dist = await realpath(resolve(process.argv[2] ?? "dist"));
const place = {
  id: "8ae6a105-84c1-4923-a547-afbb01c00150", name: "Café de recette Chromium",
  city: "Montréal", address: "123 rue de recette", description: "Fiche publique de recette.",
  latitude: null, longitude: null, avg_rating: 4.5, reviews_count: 0, price_level: 2,
  status: "open", is_open: false, amenities: [], attributes: {}, photos: [], business_categories: [],
};
const listing = `/business/${place.id}?annuaire=qmaps`;
const searchReads = [];
let listingReads = 0;
const storefront = `/api/v1/browser/places/${place.id}`;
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
    if (path === "/api/v1/browser/directory/categories") return json(res, 200, { items: [], next: null });
    if (path === "/api/v1/browser/directory/results") {
      searchReads.push(new URLSearchParams(url.search));
      return json(res, 200, { items: [place], next: null });
    }
    if (path === storefront) {
      if (req.method === "GET") listingReads++;
      return json(res, 200, place);
    }
    if (path === storefront + "/photos") return json(res, 200, { photos: [], next: null });
    if (path === storefront + "/posts" || path === storefront + "/reviews") return json(res, 200, []);
    if (path === "/api/v1/browser/me") return json(res, 401, { error: "Connexion requise" });
    if (path.startsWith("/api/")) return json(res, 404, { error: "Introuvable" });
    const spa = ["/", "/search", `/business/${place.id}`, "/qr-code", "/profile"].includes(path);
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
  const query = new URLSearchParams({ q: "x".repeat(151), city: "x".repeat(121), sort: "reviews", price: "2", vue: "carte" });
  const textField = "Recherche intelligente QMAPS", cityField = "Ville au Québec";
  await cdp.call("Page.navigate", { url: `${origin}/search?${query}` });
  await waitFor("both length errors in rendered search", () => evaluate(`
    ${input(textField)}?.getAttribute('aria-invalid') === 'true' &&
    ${input(cityField)}?.getAttribute('aria-invalid') === 'true' &&
    document.body.innerText.includes('Corrigez la recherche ou la ville')`));
  assert.equal(searchReads.length, 0, "over-length URL must not send a directory read");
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
  assert.equal(cdp.writes(), 0, "A guest browser must not attempt a write");
  console.log("Chromium launch smoke passed: invalid search, corrected filters/map, exact public listing and return, canonical QR sharing and private profile");
});
