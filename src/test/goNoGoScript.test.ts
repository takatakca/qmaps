import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { execSync, spawnSync } from "node:child_process";
import { resolve, join, delimiter } from "node:path";
import { tmpdir } from "node:os";

/**
 * Phase 13F + 13G — Smoke tests for the go/no-go script.
 */
const ROOT = resolve(__dirname, "..", "..");
const SCRIPT = resolve(ROOT, "scripts", "go-no-go.mjs");


/** Feed the report runner realistic child output without running an extra suite. */
function runFailedTests(stdout: string, stderr: string, status: number) {
  const dir = mkdtempSync(join(tmpdir(), "gng-failed-tests-"));
  try {
    writeFileSync(join(dir, "bun"), `#!/usr/bin/env node
process.stdout.write(${JSON.stringify(stdout)});
process.stderr.write(${JSON.stringify(stderr)});
process.exit(${status});
`, { mode: 0o755 });
    const result = spawnSync(process.execPath, [SCRIPT, "--json"], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, GO_NO_GO_STEPS: "Tests", PATH: dir + delimiter + (process.env.PATH || "") },
    });
    expect(result.status).toBe(1);
    return JSON.parse(result.stdout) as { decision: string; steps: { name: string; ok: boolean; error: string }[] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("scripts/go-no-go.mjs", () => {
  it("references the four expected commands", () => {
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toContain("launch:check");
    expect(src).toContain('["run", "test"]');
    expect(src).toContain("VITE_SUPABASE_URL");
    expect(src).toContain("run build");
    expect(src).toContain("release:status:file");
  });

  it("prints a Final decision line", () => {
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toContain("Final decision");
  });

  it("supports --fail-fast in source", () => {
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toContain("--fail-fast");
  });

  it("retains failing Vitest file names after warnings, without including test values or error text", () => {
    const first = "src/test/ownedMerchantEntry.test.tsx";
    const second = "src/test/goNoGoScript.test.ts";
    const report = runFailedTests(
      `  Test Files  \u001b[31m2 failed\u001b[39m (188)\n`,
      `React Router warning \n`.repeat(60) +
        `\u001b[31m FAIL \u001b[39m ${first} > test title not copied\n` +
        `AssertionError: SYNTHETIC_TEST_VALUE_DO_NOT_COPY\n` +
        ` FAIL  ${first} > duplicate file\n FAIL  ${second} > another test\n`,
      1,
    );
    expect(report.decision).toBe("NO-GO");
    expect(report.steps[0]).toMatchObject({ name: "Tests", ok: false });
    const error = report.steps[0].error;
    expect(error.match(/ownedMerchantEntry\.test\.tsx/g)).toHaveLength(1);
    expect(error).toContain(second);
    expect(error).not.toMatch(/React Router|SYNTHETIC_TEST_VALUE|test title/);
    expect(error.length).toBeLessThanOrEqual(400);
  });

  it("retains only the first exact source position of each failed suite", () => {
    const waitlist = "src/test/ownedWaitlistForm.test.tsx";
    const script = "src/test/goNoGoScript.test.ts";
    const report = runFailedTests("", [
      `\x1b[31m FAIL \x1b[39m ${waitlist} > SYNTHETIC_TITLE`,
      "AssertionError: SYNTHETIC_ASSERTION_VALUE",
      ` ❯ \x1b[36m${script}:8:3\x1b[39m`,
      ` ❯ \x1b[36m${waitlist}:271:17\x1b[39m`,
      ` ❯ ${waitlist}:275:7`,
      ` FAIL ${script} > SYNTHETIC_SECOND_TITLE`,
      ` ❯ ${script}:59`,
      "  SYNTHETIC_RAW_SOURCE_LINE",
    ].join("\n"), 1);
    expect(report.decision).toBe("NO-GO");
    expect(report.steps[0]).toMatchObject({ name: "Tests", ok: false,
      error: `Vitest failed suites: ${waitlist}:271:17, ${script}:59` });
    expect(JSON.stringify(report)).not.toMatch(/SYNTHETIC|275:7|:8:3/);
  });

  it("does not copy a fabricated path, an unrelated frame, a suffix, or arbitrary process error text", () => {
    const waitlist = "src/test/ownedWaitlistForm.test.tsx";
    const fake = "src/test/not-a-real-QMAPS-test.test.ts";
    const report = runFailedTests(` ❯ ${waitlist}:12:34\n`, [
      ` FAIL ${waitlist} > SYNTHETIC_FAILURE_DATA`,
      ` ❯ ${waitlist}:4:2 SYNTHETIC_FRAME_SUFFIX`,
      " ❯ /tmp/SYNTHETIC_EXTERNAL.test.ts:8:1",
      " ❯ src/test/../../scripts/go-no-go.test.ts:3:1",
      ` ❯ ${waitlist}:000:0`,
      ` FAIL ${fake} > SYNTHETIC_FAKE_SUITE`,
      ` ❯ ${waitlist}:77:1`,
      " FAIL src/test/../../scripts/go-no-go.test.ts > SYNTHETIC_TRAVERSAL",
    ].join("\n"), 1);
    expect(report.steps[0].error).toBe(`Vitest failed suites: ${waitlist}`);
    expect(JSON.stringify(report)).not.toMatch(/SYNTHETIC|not-a-real|12:34|77:1/);
  });

  it("reports the test exit code if no suite was identified, without copying raw warnings", () => {
    const report = runFailedTests("", "SYNTHETIC_LOG_NOT_FOR_THE_REPORT\n", 7);
    expect(report.decision).toBe("NO-GO");
    expect(report.steps[0].error).toMatch(/exit code 7/i);
    expect(report.steps[0].error).not.toContain("SYNTHETIC_LOG_NOT_FOR_THE_REPORT");
  });

  it("--json emits valid JSON with required fields", () => {
    // Run with --out to a temp path so the script writes JSON without
    // depending on the success of the underlying steps. Even on NO-GO
    // (exit 1), the JSON file is written.
    const dir = mkdtempSync(join(tmpdir(), "gng-"));
    const out = join(dir, "report.json");
    try {
      try {
        execSync(`node ${SCRIPT} --out ${out}`, {
          cwd: ROOT,
          stdio: "pipe",
          timeout: 60_000,
          env: { ...process.env, GO_NO_GO_STEPS: "Launch checks" },
        });
      } catch {
        // Non-zero exit is fine; we only need the JSON artifact.
      }
      expect(existsSync(out)).toBe(true);
      const parsed = JSON.parse(readFileSync(out, "utf8"));
      expect(parsed).toHaveProperty("decision");
      expect(["GO", "NO-GO"]).toContain(parsed.decision);
      expect(parsed).toHaveProperty("steps");
      expect(Array.isArray(parsed.steps)).toBe(true);
      expect(parsed).toHaveProperty("duration_ms");
      expect(typeof parsed.duration_ms).toBe("number");
      if (parsed.steps.length > 0) {
        expect(parsed.steps[0]).toHaveProperty("name");
        expect(parsed.steps[0]).toHaveProperty("ok");
        expect(parsed.steps[0]).toHaveProperty("duration_ms");
        expect(parsed.steps[0]).toHaveProperty("command");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
