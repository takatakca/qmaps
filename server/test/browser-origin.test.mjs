import assert from "node:assert/strict";
import test from "node:test";
import { allowedBrowserOrigin } from "../browser-origin.mjs";

test("keeps exact production browser origins when no custom list is configured", () => {
  for (const origin of ["https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"])
    assert.equal(allowedBrowserOrigin(origin, () => undefined), true);
  for (const origin of [undefined, "null", "https://qmaps.ca.invalid", "http://qmaps.ca", "https://qmaps.ca/"])
    assert.equal(allowedBrowserOrigin(origin, () => undefined), false);
});

test("isolated browser origins replace defaults and reject malformed configuration", () => {
  const getEnv = () => "https://checkout-qa.test.invalid, https://second.test.invalid:8443";
  assert.equal(allowedBrowserOrigin("https://checkout-qa.test.invalid", getEnv), true);
  assert.equal(allowedBrowserOrigin("https://second.test.invalid:8443", getEnv), true);
  assert.equal(allowedBrowserOrigin("https://qmaps.ca", getEnv), false);
  for (const config of [" ", ",", "https://checkout-qa.test.invalid,", "http://checkout-qa.test.invalid",
    "https://checkout-qa.test.invalid/path", "https://user:password@checkout-qa.test.invalid", "*"])
    assert.equal(allowedBrowserOrigin("https://checkout-qa.test.invalid", () => config), false);
});
