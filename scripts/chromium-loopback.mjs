import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function bounded(work, label, milliseconds = 5_000) {
  let timer;
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout: ${label}`)), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

export async function waitFor(label, inspect, milliseconds = 12_000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    const result = await inspect();
    if (result) return result;
    await delay(90);
  }
  throw new Error(`Timeout: ${label}`);
}

async function connect(url, origin, writable) {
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
      const approvedWrite = local && !read && writable(target.pathname, browserRequest.method);
      if (local && !read && !approvedWrite) blockedLocalWrites++;
      const safe = (local && (read || approvedWrite)) || ["data:", "blob:"].includes(target.protocol);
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

export async function withLoopbackChromium(site, run, { writable = () => false } = {}) {
  let browser, profile, cdp;
  try {
    const binaries = process.env.CHROME_BIN ? [process.env.CHROME_BIN] : ["google-chrome", "chromium", "chromium-browser"];
    const executable = binaries.find(bin => spawnSync(bin, ["--version"], { timeout: 10_000, stdio: "ignore" }).status === 0);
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
    // A cold runner can expose DevTools before the first page is ready.
    // This startup budget does not relax any route or user-flow assertion.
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
    }, 30_000).catch(error => { throw new Error(error.message + (diagnostics.trim() ? "\n" + diagnostics.trim() : ""), { cause: error }); });
    cdp = await connect(ws, origin, writable);
    const evaluate = async expression => {
      let result;
      try { result = await cdp.call("Runtime.evaluate", { expression, returnByValue: true, userGesture: true }); }
      catch (error) {
        if (/execution context|Cannot find context|Inspected target navigated/i.test(error.message)) return undefined;
        throw error;
      }
      if (result.exceptionDetails) throw new Error(`Browser script failed: ${result.exceptionDetails.text}`);
      return result.result.value;
    };
    return await run({ origin, cdp, evaluate });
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
}
