#!/usr/bin/env node
/**
 * Phase 13F + 13G — Final go/no-go gate.
 *
 * Runs, in order:
 *   1. bun run launch:check
 *   2. bun run test
 *   3. bun run build
 *   4. bun run release:status:file
 *
 * CLI flags (Phase 13G):
 *   --json             Emit a machine-readable JSON report to stdout.
 *   --out <path>       Write the JSON report to <path> (implies --json).
 *   --fail-fast        Stop at the first failing step.
 *
 * Exits 0 (GO) only if all steps pass.
 */
import { execSync } from "node:child_process";
import { writeFileSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const argv = process.argv.slice(2);
const jsonMode = argv.includes("--json") || argv.includes("--out");
const failFast = argv.includes("--fail-fast");
const outIdx = argv.indexOf("--out");
const outPath = outIdx >= 0 ? argv[outIdx + 1] : null;

const allSteps = [
  { name: "Launch checks", cmd: "bun", args: ["run", "launch:check"] },
  // Same vitest the CI "Test" step already runs. bunx can resolve a different package.
  { name: "Tests", cmd: "bun", args: ["run", "test"] },
  { name: "Build", cmd: "bun", args: ["run", "build"] },
  { name: "Release status snapshot", cmd: "bun", args: ["run", "release:status:file"] },
];

// Internal: GO_NO_GO_STEPS filters which steps run (comma-separated names).
// Used by tests to keep CI runs cheap. Not part of the public CLI.
const stepFilter = process.env.GO_NO_GO_STEPS
  ? new Set(process.env.GO_NO_GO_STEPS.split(",").map((s) => s.trim()))
  : null;
const steps = stepFilter ? allSteps.filter((s) => stepFilter.has(s.name)) : allSteps;

function envForStep(name) {
  const env = { ...process.env };
  // CI sets these to an empty string when the secret is missing. An empty
  // Supabase URL crashes client setup during tests. The Test step leaves
  // them unset, which is what the suite already passes with.
  if (name === "Tests") {
    for (const key of ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_PROJECT_ID"]) {
      if (!env[key]) delete env[key];
    }
  }
  return env;
}

const suitePath = String.raw`src/test/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:test|spec)\.[cm]?[jt]sx?`;
const failureHeading = new RegExp(String.raw`^[\t ]*FAIL[\t ]+(${suitePath})(?=[\t >\r]|$)`);
const sourceFrame = new RegExp(String.raw`^[\t ]*❯[\t ]+(${suitePath}):([1-9][0-9]{0,5})(?::([1-9][0-9]{0,5}))?[\t ]*\r?$`);

function repositoryTest(path) {
  const file = resolve(ROOT, path);
  try {
    return realpathSync(file) === file && statSync(file).isFile();
  } catch { return false; }
}

function failedTestSources(stdout, stderr) {
  const suites = new Map();
  // Keep the association with one Vitest failure heading in one stream.
  // Never infer a source position from an assertion, a warning or another suite.
  for (const stream of [stderr, stdout]) {
    let current = null;
    for (const line of stream.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").split("\n")) {
      if (/^[\t ]*FAIL(?:[\t ]|$)/.test(line)) {
        const path = failureHeading.exec(line)?.[1];
        current = path && (suites.has(path) || repositoryTest(path)) ? path : null;
        if (current && !suites.has(current)) suites.set(current, "");
      } else if (current && !suites.get(current)) {
        const frame = sourceFrame.exec(line);
        if (frame && frame[1] === current) suites.set(current, ":" + frame[2] + (frame[3] ? ":" + frame[3] : ""));
      }
    }
  }
  const prefix = "Vitest failed suites: ";
  const items = [];
  let length = prefix.length;
  for (const [path, position] of suites) {
    const item = path + position;
    const added = item.length + (items.length ? 2 : 0);
    if (length + added > 400) break;
    items.push(item);
    length += added;
  }
  return items.length ? prefix + items.join(", ") : null;
}

function testFailure(e, stdout, stderr) {
  // Report only a known test path and a numeric source frame, never a test
  // title, an assertion value, a source excerpt, or arbitrary output.
  const sources = failedTestSources(stdout, stderr);
  if (sources) return sources;
  if (/^SIG[A-Z0-9]+$/.test(e?.signal ?? "")) return `Vitest terminated by ${e.signal}. No failing suite identified.`;
  if (Number.isInteger(e?.status)) return `Vitest exit code ${e.status}. No failing suite identified.`;
  if (/^E[A-Z0-9]+$/.test(e?.code ?? "")) return `Vitest process error ${e.code}. No failing suite identified.`;
  return "Vitest failed before identifying a suite.";
}

const results = [];
const overallStart = Date.now();

if (!jsonMode) {
  console.log("\nQMAPS Go / No-Go Gate\n=====================\n");
}

for (const step of steps) {
  const command = `${step.cmd} ${step.args.join(" ")}`;
  if (!jsonMode) process.stdout.write(`${step.name} … `);
  const start = Date.now();
  let ok = true;
  let error = null;
  try {
    execSync(command, { cwd: ROOT, encoding: "utf8", stdio: "pipe", env: envForStep(step.name) });
  } catch (e) {
    ok = false;
    const stderr = e && typeof e === "object" && "stderr" in e ? String(e.stderr ?? "") : "";
    const stdout = e && typeof e === "object" && "stdout" in e ? String(e.stdout ?? "") : "";
    error = step.name === "Tests" ? testFailure(e, stdout, stderr)
      : (stderr || stdout || (e && e.message) || String(e)).slice(0, 400);
  }
  const duration_ms = Date.now() - start;
  results.push({ name: step.name, ok, duration_ms, command, ...(error ? { error } : {}) });
  if (!jsonMode) console.log(ok ? `PASS ✅ (${duration_ms}ms)` : `FAIL ❌ (${duration_ms}ms)`);
  if (!ok && failFast) break;
}

const total_duration_ms = Date.now() - overallStart;
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok);
const total = results.length;
const decision = failed.length === 0 && total > 0 ? "GO" : "NO-GO";

const report = {
  decision,
  passed,
  failed: failed.length,
  total,
  duration_ms: total_duration_ms,
  steps: results.map(({ name, ok, duration_ms, command, error }) => ({
    name,
    ok,
    duration_ms,
    command,
    ...(error ? { error } : {}),
  })),
};

if (outPath) {
  const abs = resolve(ROOT, outPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, JSON.stringify(report, null, 2) + "\n", "utf8");
}

if (jsonMode) {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} else {
  console.log("");
  console.log(`Results: ${passed}/${total} passed`);
  if (failed.length) {
    console.log("");
    for (const f of failed) {
      console.log(`  ❌ ${f.name}`);
    }
  }
  const icon = decision === "GO" ? "🚀" : "🛑";
  console.log("");
  console.log(`Final decision: ${decision} ${icon}`);
  console.log("");
}

process.exit(decision === "GO" ? 0 : 1);
