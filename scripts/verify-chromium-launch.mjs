import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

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
    const spa = path === "/" || path === "/search" || path === `/business/${place.id}`;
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

async function bounded(work, label, milliseconds = 5_000) {
  let timer;
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout: ${label}`)), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

async function waitFor(label, inspect, milliseconds = 12_000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    const result = await inspect();
    if (result) return result;
    await delay(90);
  }
  throw new Error(`Timeout: ${label}`);
}

async function connect(url, origin) {
  const socket = new WebSocket(url);
  const pending = new Map();
  let sequence = 0;
  let blockedLocalWrites = 0;
  function call(method, params = {}) {
    const id = ++sequence;
    const work = new Promise((resolveResponse, reject) => {
      pending.set(id, { resolveResponse, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    return bounded(work, method).finally(() => pending.delete(id));
  }
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (request) {
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolveResponse(message.result);
    } else if (message.method === "Fetch.requestPaused") {
      const { requestId, request: browserRequest } = message.params;
      const target = new URL(browserRequest.url);
      const local = target.origin === origin;
      const read = ["GET", "HEAD"].includes(browserRequest.method);
      if (local && !read) blockedLocalWrites++;
      const safe = (local && read) || ["data:", "blob:"].includes(target.protocol);
      void call(safe ? "Fetch.continueRequest" : "Fetch.failRequest",
        safe ? { requestId } : { requestId, errorReason: "BlockedByClient" }).catch(() => {});
    }
  });
  socket.addEventListener("close", () => {
    for (const { reject } of pending.values()) reject(new Error("Chrome DevTools connection closed"));
  });
  try {
    await bounded(new Promise((ready, reject) => {
      socket.addEventListener("open", ready, { once: true });
      socket.addEventListener("error", () => reject(new Error("Chrome DevTools connection failed")), { once: true });
    }), "Chrome DevTools connection");
    await call("Network.enable");
    await call("Network.setBypassServiceWorker", { bypass: true });
    await call("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    return { call, close: () => socket.close(), writes: () => blockedLocalWrites };
  } catch (error) {
    socket.close();
    throw error;
  }
}

let browser, profile, cdp;
try {
  await access(join(dist, "index.html"));
  const binaries = process.env.CHROME_BIN ? [process.env.CHROME_BIN] : ["google-chrome", "chromium", "chromium-browser"];
  const executable = binaries.find(bin => spawnSync(bin, ["--version"], { timeout: 3_000, stdio: "ignore" }).status === 0);
  assert.ok(executable, "Install Chrome/Chromium or set CHROME_BIN to the executable");
  await bounded(new Promise((ready, reject) => {
    site.once("error", reject);
    site.listen(0, "127.0.0.1", ready);
  }), "loopback fixture startup");
  const origin = `http://127.0.0.1:${site.address().port}`;
  profile = await mkdtemp(join(tmpdir(), "qmaps-launch-chrome-"));
  browser = spawn(executable, ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu",
    "--disable-dev-shm-usage", "--disable-background-networking", "--disable-component-update", "--disable-default-apps",
    "--disable-extensions", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    ...(process.env.CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : []), "--window-size=1280,900", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"], detached: true });
  let launchError;
  let diagnostics = "";
  browser.stderr.on("data", chunk => { diagnostics = (diagnostics + chunk.toString()).slice(-2048); });
  browser.once("error", error => { launchError = error; });
  const ws = await waitFor("Chrome page debugger", async () => {
    if (launchError) throw launchError;
    if (browser.exitCode !== null || browser.signalCode !== null)
      throw new Error(`Chrome exited (${browser.exitCode ?? browser.signalCode}) before opening DevTools`);
    try {
      const [port] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n");
      if (!/^\d{1,5}$/.test(port)) return null;
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(900) });
      const pages = await response.json();
      const page = pages.find(target => target.type === "page" && target.url === "about:blank");
      const socket = page && new URL(page.webSocketDebuggerUrl);
      return socket?.protocol === "ws:" && socket.hostname === "127.0.0.1" && socket.port === port ? socket.href : null;
    } catch { return null; }
  }).catch(error => { throw new Error(error.message + (diagnostics.trim() ? "\n" + diagnostics.trim() : ""), { cause: error }); });
  cdp = await connect(ws, origin);
  const evaluate = async expression => {
    const result = await cdp.call("Runtime.evaluate", { expression, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(`Browser script failed: ${result.exceptionDetails.text}`);
    return result.result.value;
  };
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
  assert.equal(cdp.writes(), 0, "A guest browser must not attempt a write");
  console.log("Chromium launch smoke passed: invalid search, corrected filters/map, exact public listing and return");
} finally {
  cdp?.close();
  if (browser?.pid && browser.exitCode === null) {
    try { process.kill(-browser.pid, "SIGTERM"); } catch { /* Process already stopped. */ }
    await waitFor("browser exit", () => browser.exitCode !== null || browser.signalCode !== null, 2_000).catch(() => {
      try { process.kill(-browser.pid, "SIGKILL"); } catch { /* Process already stopped. */ }
    });
  }
  if (site.listening) {
    site.closeAllConnections();
    await bounded(new Promise(ready => site.close(ready)), "fixture shutdown");
  }
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 2 });
}
