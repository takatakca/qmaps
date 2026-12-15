import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("QMAPS deployment pipeline contract", () => {
  const yaml = readFileSync(
    resolve(process.cwd(), ".github/workflows/qmaps-ssh-deploy.yml"),
    "utf8",
  );

  it("requires explicit opt-in and an approved main CI revision", () => {
    expect(yaml).toContain("QMAPS_DEPLOY_ENABLED == 'true'");
    expect(yaml).toContain("refs/heads/main");
    expect(yaml).toContain("workflow_run.conclusion == 'success'");
    expect(yaml).toContain("workflow_run.head_repository.full_name == github.repository");
    expect(yaml).toContain("git ls-remote origin refs/heads/main");
    expect(yaml).toContain("git rev-parse HEAD");
    expect(yaml).toContain("actions: read");
    expect(yaml).toContain("Require successful main CI before manual dispatch");
    expect(yaml).toContain("github.event.workflow_run.head_branch == 'main'");
    expect(yaml).toContain("gh api -X GET");
    expect(yaml).toContain('select(.head_sha == $sha and .conclusion == "success"');
    expect(yaml).toContain("Manual deploy refused");
    expect(yaml).toContain("Unsafe SSH web root path");
  });

  it("builds on GitHub and verifies the exact published SHA", () => {
    expect(yaml).toContain("bun run build");
    expect(yaml).toContain('dist/qmaps-release.json');
    expect(yaml).toContain("rsync -az");
    expect(yaml).not.toContain("rsync -az --delete");
    expect(yaml).toContain("Verify exact deployed revision");
    expect(yaml).toContain('"$BASE_URL/qmaps-release.json"');
    expect(yaml).toContain('if [ "$RELEASE" != "$EXPECTED" ]; then');
    expect(yaml).toContain("StrictHostKeyChecking=yes");
  });
});

describe("QMAPS read-only production verification", () => {
  const workflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/qmaps-production-readonly.yml"),
    "utf8",
  );
  const steps = workflow.split(/^ {6}- name: /m);
  const initialCheck = steps.findIndex(step => step.startsWith("Verify independent API, proxy routes"));
  const finalCheck = steps.findIndex(step => step.startsWith("Recheck the independent API revision"));

  it("checks the expected API SHA before and after successful authenticated reads", () => {
    expect(initialCheck).toBeGreaterThan(-1);
    expect(finalCheck).toBeGreaterThan(initialCheck);
    for (const role of ["client", "merchant", "admin"]) {
      const roleCheck = steps.findIndex(step => step.startsWith("Verify dedicated " + role + " QA"));
      expect(roleCheck).toBeGreaterThan(initialCheck);
      expect(roleCheck).toBeLessThan(finalCheck);
    }

    expect(steps[finalCheck]).toContain("if: success() && inputs.qa_scope != 'public'");
    expect(steps[finalCheck]).toContain("EXPECTED_API_SHA: ${{ inputs.api_sha }}");
    expect(steps[finalCheck]).toContain('run: node scripts/verify-live-routing.mjs --api-sha "$EXPECTED_API_SHA"');
  });

  it.each([
    ["client", ["CLIENT", "OBSERVER"]],
    ["merchant", ["MERCHANT"]],
    ["admin", ["ADMIN"]],
  ] as const)("uses existing sessions for %s in production", (role, accounts) => {
    const step = steps.find(candidate => candidate.startsWith("Verify dedicated " + role + " QA"));
    expect(step).toMatch(/run: node scripts\/verify-authenticated-routing\.mjs --live-qa .* --existing-sessions/);
    for (const account of accounts) {
      const variable = `QMAPS_QA_${account}_SESSIONS`;
      expect(step).toContain(`${variable}: \${{ secrets.${variable} }}`);
    }
    expect(step).not.toMatch(/QMAPS_QA_\w+_PASSWORD/);
  });
});
