// Runs the real audit CLI with neither real psql nor Docker reachable on PATH.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const audit = fileURLToPath(new URL("./audit-migrations-registry.mjs", import.meta.url));
const migrations = readdirSync(new URL("../server/db/upgrades/", import.meta.url))
  .filter(name => /^[0-9]{3}-[a-z0-9.-]+\.sql$/.test(name)).sort();
const appliedAt = "2026-12-12 00:00:00+00";
const rows = migrations.map(name => [name, appliedAt, appliedAt].join("|")).join("\n");
const readOnly = "-c default_transaction_read_only=on";
const query = "SELECT filename, min(applied_at) OVER (), max(applied_at) OVER () " +
  "FROM qmaps_private.schema_migrations ORDER BY filename";
const psqlArgs = ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", query];
const containerId = "012345abcdef";

function runAudit(t, args, reply = rows) {
  const directory = mkdtempSync(join(tmpdir(), "qmaps-audit-target-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const trace = join(directory, "invocation");
  writeFileSync(trace, "");
  for (const command of ["psql", "docker"]) {
    writeFileSync(join(directory, command), `#!/bin/sh
printf '%s\\n' '${command}' "$PGOPTIONS" "$PGHOST" "$PGPORT" "$@" >> "$AUDIT_TRACE"
printf '%s\\n' "$AUDIT_ROWS"
`, { mode: 0o700 });
  }
  const result = spawnSync(process.execPath, [audit, ...args], {
    encoding: "utf8",
    env: {
      PATH: directory,
      PGHOST: "registry-audit.invalid",
      PGPORT: "25492",
      AUDIT_TRACE: trace,
      AUDIT_ROWS: reply,
    },
  });
  assert.ifError(result.error);
  const invoked = readFileSync(trace, "utf8");
  return { ...result, invoked: invoked ? invoked.slice(0, -1).split("\n") : [] };
}

function assertConformingReport(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    expectedUpgrades: migrations.length,
    appliedRows: migrations.length,
    firstApplied: appliedAt,
    lastApplied: appliedAt,
    missing: [],
    unknown: [],
    ok: true,
  });
}

test("the explicit local mode with no option invokes psql with a read-only session", t => {
  const result = runAudit(t, []);
  assertConformingReport(result);
  assert.deepEqual(result.invoked, ["psql", readOnly, "registry-audit.invalid", "25492", ...psqlArgs]);
});

test("a container option invokes Docker exec on only the requested ID", t => {
  for (const id of [containerId, "a".repeat(64)]) {
    const result = runAudit(t, ["--container", id]);
    assertConformingReport(result);
    assert.deepEqual(result.invoked, [
      "docker", "", "registry-audit.invalid", "25492", "exec", "-e", "PGOPTIONS=" + readOnly, id, "psql",
      ...psqlArgs, "-h", "/var/run/postgresql", "-U", "postgres", "-d", "qmaps",
    ]);
  }
});

test("reports precise PostgreSQL migration times across the repeated Toronto hour", t => {
  const firstApplied = "2026-11-01 01:03:00.123456-04";
  const lastApplied = "2026-11-01 01:02:00.987654-05";
  const chronologicalRows = migrations.map(name => [name, firstApplied, lastApplied].join("|")).join("\n");
  const result = runAudit(t, [], chronologicalRows);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.invoked.slice(-psqlArgs.length), psqlArgs);
  const report = JSON.parse(result.stdout);
  assert.equal(report.firstApplied, firstApplied);
  assert.equal(report.lastApplied, lastApplied);
});

test("reports no application times for an empty registry", t => {
  const result = runAudit(t, [], "");
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.appliedRows, 0);
  assert.equal(report.firstApplied, null);
  assert.equal(report.lastApplied, null);
  assert.deepEqual(report.missing, migrations);
});

for (const [reason, args] of [
  ["missing container ID", ["--container"]],
  ["empty container ID", ["--container", ""]],
  ["malformed container ID", ["--container", "not-a-container"]],
  ["newline in container ID", ["--container", containerId + "\n"]],
  ["too short container ID", ["--container", "a".repeat(11)]],
  ["too long container ID", ["--container", "a".repeat(65)]],
  ["repeated container option", ["--container", containerId, "--container", "a".repeat(64)]],
  ["trailing container option", ["--container", containerId, "--container"]],
  ["unexpected option", ["--other", containerId]],
]) {
  test(`rejects ${reason} before launching a command`, t => {
    const result = runAudit(t, args);
    assert.deepEqual(result.invoked, []);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Usage:|Identifiant de conteneur Docker invalide/);
  });
}
