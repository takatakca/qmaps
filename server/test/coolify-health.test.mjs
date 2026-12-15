import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const readFlow = name => readFileSync(new URL("../../.github/workflows/qmaps-" + name + "-readonly.yml", import.meta.url), "utf8");
const metadata = readFlow("coolify-metadata");
const merchant = readFlow("owner-review-existing-session");

test("operator checks are manual and isolated, unavailable inputs stop the check", () => {
  for (const [flow, environment] of [[metadata, "qmaps-coolify-readonly"], [merchant, "qmaps-merchant-qa-readonly"]]) {
    assert.match(flow, /^  workflow_dispatch:/m);
    assert.doesNotMatch(flow, /^  push:|exit 0/m);
    assert.ok(flow.includes("environment: " + environment));
  }
  assert.doesNotMatch(metadata, /QMAPS_QA_|secrets\.COOLIFY_/);
  assert.doesNotMatch(merchant, /COOLIFY/);
});

// Override curl in the shell. No network, credentials or real service needed.
for (const [code, exit, ok] of [["200", 0, true], ["503", 0, false], ["000", 28, false],
  ["204", 0, false], ["200", 18, false], ["302", 0, false]]) {
  test("health HTTP " + code + " curl " + exit, () => {
    const shell = 'curl() { printf "%s 0.1 0.2 0.3 0.4" "$STATUS"; return "$EXIT"; }\nsource scripts/check-coolify-health.sh';
    const result = spawnSync("bash", ["-c", shell], {
      cwd: new URL("../../", import.meta.url), encoding: "utf8",
      env: { PATH: process.env.PATH, STATUS: code, EXIT: String(exit), COOLIFY_API_BASE: "https://example.invalid" },
    });
    assert.equal(result.status, ok ? 0 : 1, result.stderr);
    assert.ok(result.stdout.includes("curl_exit=" + exit + " http_status=" + code + " dns=0.1 connect=0.2 tls=0.3 first_byte=0.4"));
  });
}
