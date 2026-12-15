import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

const metadataStep = metadata.split("\n        run: |\n")[1].replace(/^ {10}/gm, "");

function inspectMetadata(application) {
  const mock = `curl() {
  local output
  while [[ $# -gt 1 ]]; do
    if [[ $1 == --output ]]; then
      output=$2
      shift
    fi
    shift
  done
  case "$1" in
    "$COOLIFY_API_BASE/projects/$QMAPS_PROJECT_UUID")
      printf '%s' '{"uuid":"project-uuid","name":"Projet de recette"}' > "$output" ;;
    "$COOLIFY_API_BASE/projects/$QMAPS_PROJECT_UUID/$QMAPS_ENVIRONMENT_UUID")
      printf '%s' '{"uuid":"environment-uuid","name":"Environnement de recette"}' > "$output" ;;
    "$COOLIFY_API_BASE/applications/$QMAPS_APPLICATION_UUID")
      printf '%s' "$MOCK_APPLICATION" > "$output" ;;
    *) return 1 ;;
  esac
  printf '200'
}`;
  return spawnSync("bash", ["-c", mock + "\n" + metadataStep], {
    cwd: new URL("../../", import.meta.url), encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      TMPDIR: tmpdir(),
      COOLIFY_API_BASE: "https://example.invalid",
      COOLIFY_BEARER_TOKEN: "fixture-token",
      QMAPS_PROJECT_UUID: "project-uuid",
      QMAPS_ENVIRONMENT_UUID: "environment-uuid",
      QMAPS_APPLICATION_UUID: "application-uuid",
      MOCK_APPLICATION: JSON.stringify(application),
    },
  });
}

test("metadata confirms the project, environment and application UUIDs", () => {
  const result = inspectMetadata({ uuid: "application-uuid", name: "Application de recette", docker_compose_raw: "fixture-content" });
  assert.equal(result.status, 0, result.stderr);
  const resources = result.stdout.split("\n").filter(line => line.startsWith("{")).map(JSON.parse);
  assert.deepEqual(resources.map(resource => resource.uuid), ["project-uuid", "environment-uuid", "application-uuid"]);
  assert.equal(resources[2].has_compose_raw, true);
  assert.doesNotMatch(result.stdout, /fixture-content|fixture-token/);
});

for (const [description, uuid] of [["missing", undefined], ["mismatched", "other-application"]]) {
  test(`metadata rejects an application with a ${description} UUID`, () => {
    const result = inspectMetadata({ uuid, name: "Autre application" });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /application metadata UUID mismatch/);
    assert.doesNotMatch(result.stdout, /Autre application|other-application/);
  });
}
