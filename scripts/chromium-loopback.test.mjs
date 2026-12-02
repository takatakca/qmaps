import assert from "node:assert/strict";
import test from "node:test";
import { chromePageDebuggerProbe } from "./chromium-loopback.mjs";

const port = "43123";
const http = `http://127.0.0.1:${port}`;
const ws = `ws://127.0.0.1:${port}`;
const browserPath = "/devtools/browser/browser-fixture";
const blank = {
  type: "page", url: "about:blank", id: "page-fixture",
  webSocketDebuggerUrl: ws + "/devtools/page/page-fixture",
};
const browser = { Browser: "Chrome/fixture", webSocketDebuggerUrl: ws + browserPath };
function fixture(replies, activePort = `${port}\n${browserPath}\n`) {
  const calls = [];
  const probe = chromePageDebuggerProbe("fixture", {
    readActivePort: async () => activePort,
    request: async (url, { method, redirect, signal }) => {
      calls.push({ url, method, redirect, bounded: signal instanceof AbortSignal });
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return { ok: reply !== undefined, json: async () => reply };
    },
  });
  return { probe, calls };
}
const get = path => ({ url: http + path, method: "GET", redirect: "error", bounded: true });
const create = { url: http + "/json/new?about:blank", method: "PUT", redirect: "error", bounded: true };

test("a valid existing blank page does not create another target", async () => {
  const { probe, calls } = fixture([[blank]]);
  assert.equal(await probe.inspect(), blank.webSocketDebuggerUrl);
  assert.deepEqual(calls, [get("/json/list")]);
});

test("a verified browser without an initial page creates one explicit blank target", async () => {
  const { probe, calls } = fixture([[], browser, blank]);
  assert.equal(await probe.inspect(), blank.webSocketDebuggerUrl);
  assert.deepEqual(calls, [get("/json/list"), get("/json/version"), create]);
});

test("an existing application page is not attached", async () => {
  const app = { ...blank, url: "https://example.invalid/app" };
  const { probe, calls } = fixture([[app], browser, blank]);
  assert.equal(await probe.inspect(), blank.webSocketDebuggerUrl);
  assert.deepEqual(calls, [get("/json/list"), get("/json/version"), create]);
});

test("an ambiguous creation is never replayed and can be recovered by the next page list", async () => {
  const { probe, calls } = fixture([[], browser, new Error("fixture timeout"), [], [blank]]);
  assert.equal(await probe.inspect(), null);
  assert.equal(await probe.inspect(), null);
  assert.equal(await probe.inspect(), blank.webSocketDebuggerUrl);
  assert.deepEqual(calls, [get("/json/list"), get("/json/version"), create, get("/json/list"), get("/json/list")]);
});

test("no creation occurs before the loopback browser identity is verified", async () => {
  for (const reported of [undefined, [], { ...browser, webSocketDebuggerUrl: ws + "/devtools/browser/other" },
    { ...browser, webSocketDebuggerUrl: "ws://example.invalid:43123" + browserPath }]) {
    const { probe, calls } = fixture([[], reported]);
    assert.equal(await probe.inspect(), null);
    assert.deepEqual(calls, [get("/json/list"), get("/json/version")]);
  }
  const badPort = fixture([], "80000\n/devtools/browser/browser-fixture\n");
  assert.equal(await badPort.probe.inspect(), null);
  assert.deepEqual(badPort.calls, []);
  const unreadyList = fixture([{}]);
  assert.equal(await unreadyList.probe.inspect(), null);
  assert.deepEqual(unreadyList.calls, [get("/json/list")]);
});

test("invalid blank target payloads fail closed without a creation or attachment", async () => {
  for (const webSocketDebuggerUrl of ["ws://example.invalid:43123/devtools/page/page-fixture",
    "ws://127.0.0.1:43124/devtools/page/page-fixture", ws + "/devtools/page/other",
    ws + "/devtools/page/page-fixture?unexpected=1"]) {
    const { probe, calls } = fixture([[{ ...blank, webSocketDebuggerUrl }]]);
    assert.equal(await probe.inspect(), null);
    assert.deepEqual(calls, [get("/json/list")]);
  }
});

test("a creation response for a different page is never attached or recreated", async () => {
  const app = { ...blank, url: "https://example.invalid/app" };
  const { probe, calls } = fixture([[], browser, app, [app]]);
  assert.equal(await probe.inspect(), null);
  assert.equal(await probe.inspect(), null);
  assert.deepEqual(calls, [get("/json/list"), get("/json/version"), create, get("/json/list")]);
});
