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

describe("QMAPS collections read-only diagnostic", () => {
  const workflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/qmaps-collections-live-readonly.yml"),
    "utf8",
  );

  it("checks the selected Web SHA for manual runs and the base SHA for pull requests", () => {
    expect(workflow).toMatch(/^ {2}workflow_dispatch:\n {4}inputs:\n {6}web_sha:/m);
    expect(workflow).toContain("github.event_name == 'workflow_dispatch' && (inputs.web_sha || github.sha)");
    expect(workflow).toContain("ref: ${{ github.base_ref }}");
    expect(workflow).toContain("|| steps.web_base.outputs.commit || github.event.pull_request.base.sha ||");
    expect(workflow.indexOf("id: web_base")).toBeGreaterThan(-1);
    expect(workflow.indexOf("id: web_base")).toBeLessThan(workflow.indexOf("id: api"));
    expect(workflow).toContain('node scripts/verify-live-routing.mjs --web-sha "$EXPECTED_WEB_SHA"');
  });

  it("counts only fully validated release responses toward API convergence", () => {
    expect(workflow.match(/releaseShas\.push\(/g)).toHaveLength(1);
    expect(workflow).toContain('if (row.ok && label.endsWith("release")) releaseShas.push(data.sha);');
    expect(workflow).toContain('row.ok = response.status === expected && row.contentType === "application/json" && check.ok;');
    expect(workflow).toContain("releaseShas.length !== targets.length");
  });

  it("requires a private JSON 401 from the directory preferences on both Web domains", () => {
    const publicTargets = [...workflow.matchAll(/\{ name: "([^"]+)",.*checkDirectoryPreferences: true \}/g)];
    expect(publicTargets.map(target => target[1])).toEqual(["qmaps.ca proxy", "www.qmaps.ca proxy"]);
    expect(workflow).toContain('target.base + "/me/directory-preferences", 401');
    expect(workflow).toContain("refusesGuest(data) && preventsCaching(headers)");
    expect(workflow).toContain('method: "GET"');
    expect(workflow).toContain('credentials: "omit"');
  });
});

describe("QMAPS read-only production verification", () => {
  const publicWorkflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/qmaps-production-readonly.yml"),
    "utf8",
  );
  const merchantWorkflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/qmaps-owner-review-existing-session-readonly.yml"),
    "utf8",
  );

  function jobBlock(name: string): string {
    const start = publicWorkflow.indexOf(`  ${name}:\n`);
    if (start < 0) return "";
    const rest = publicWorkflow.slice(start);
    const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
    return next < 0 ? rest : rest.slice(0, next + 1);
  }

  const publicJob = jobBlock("public-evidence");
  const clientJob = jobBlock("client-evidence");
  const merchantJob = jobBlock("merchant-evidence");
  const adminJob = jobBlock("admin-evidence");

  it("keeps the public job credential-free and validates the exact API SHA", () => {
    expect(publicWorkflow).toMatch(/^on:\n {2}workflow_dispatch:/m);
    expect(publicWorkflow).toContain("contents: read");
    expect(publicJob).toContain('ref: ${{ github.sha }}');
    expect(publicJob).toContain("persist-credentials: false");
    expect(publicJob).not.toMatch(/secrets\b|QMAPS_QA_|PASSWORD|--existing-sessions/);
    expect(publicJob).toContain('[[ "$EXPECTED_API_SHA" =~ ^[a-f0-9]{40}$ ]]');
    expect(publicJob).toContain('args=(--api-sha "$EXPECTED_API_SHA")');
    expect(publicJob).toContain('args+=(--claim-withdrawal-route "$PUBLIC_LISTING_ID")');
    expect(publicJob).toContain('args+=(--owner-editor-routes "$PUBLIC_LISTING_ID")');
    expect(publicJob).toContain('args+=(--owner-reviews "$PUBLIC_LISTING_ID")');
    expect(publicJob).toContain('args+=(--ownership-console)');
    expect(publicJob).toContain('--subscription-route "$PUBLIC_LISTING_ID"');
    expect(publicJob).toContain('--claim-receipt-route "$PUBLIC_LISTING_ID"');
    expect(publicJob).toContain('node scripts/verify-live-routing.mjs "${args[@]}"');
  });

  it("offers anonymous scopes and routes authenticated scopes to distinct protected jobs", () => {
    const options = publicWorkflow.match(/^ {8}options:\n((?: {10}- [\w-]+\n)+)/m)?.[1] ?? "";
    const scopes = Array.from(options.matchAll(/^ {10}- ([\w-]+)$/gm), match => match[1]);
    expect(scopes).toEqual([
      "public", "claim-receipt", "claim-withdrawal", "owner-editor", "owner-reviews", "ownership-console",
      "client", "merchant", "approved-claim", "admin", "admin-approval",
    ]);
    expect(clientJob).toContain("environment: qmaps-client-qa-readonly");
    expect(merchantJob).toContain("environment: qmaps-merchant-qa-readonly");
    expect(adminJob).toContain("environment: qmaps-admin-qa-readonly");
    for (const job of [clientJob, merchantJob, adminJob]) {
      expect(job).toContain("needs: public-evidence");
      expect(job).toContain("persist-credentials: false");
    }
    expect(clientJob).toContain("if: ${{ inputs.qa_scope == 'client' }}");
    expect(merchantJob).toContain("inputs.qa_scope == 'merchant'");
    expect(merchantJob).toContain("inputs.qa_scope == 'owner-editor'");
    expect(merchantJob).toContain("inputs.qa_scope == 'approved-claim'");
    expect(adminJob).toContain("inputs.qa_scope == 'admin'");
    expect(adminJob).toContain("inputs.qa_scope == 'admin-approval'");
  });

  it("injects only the matching role's existing sessions into each protected job", () => {
    expect(clientJob).toContain("QMAPS_QA_CLIENT_SESSIONS: ${{ secrets.QMAPS_QA_CLIENT_SESSIONS }}");
    expect(clientJob).toContain("QMAPS_QA_OBSERVER_SESSIONS: ${{ secrets.QMAPS_QA_OBSERVER_SESSIONS }}");
    expect(clientJob).not.toMatch(/QMAPS_QA_MERCHANT_|QMAPS_QA_ADMIN_|PASSWORD/);
    expect(clientJob).toContain("--client-only --existing-sessions");

    expect(merchantJob).toContain("QMAPS_QA_MERCHANT_SESSIONS: ${{ secrets.QMAPS_QA_MERCHANT_SESSIONS }}");
    expect(merchantJob).not.toMatch(/QMAPS_QA_CLIENT_|QMAPS_QA_OBSERVER_|QMAPS_QA_ADMIN_|PASSWORD/);
    expect(merchantJob).toContain('--existing-sessions');

    expect(adminJob).toContain("QMAPS_QA_ADMIN_SESSIONS: ${{ secrets.QMAPS_QA_ADMIN_SESSIONS }}");
    expect(adminJob).toContain("QMAPS_QA_APPROVED_CLAIM_ID: ${{ secrets.QMAPS_QA_APPROVED_CLAIM_ID }}");
    expect(adminJob).not.toMatch(/QMAPS_QA_CLIENT_|QMAPS_QA_OBSERVER_|QMAPS_QA_MERCHANT_|PASSWORD/);
    expect(adminJob).toContain("--existing-sessions");
  });

  it("rechecks the exact deployed API SHA before and after every authenticated journey", () => {
    for (const job of [clientJob, merchantJob, adminJob]) {
      expect(job.match(/node scripts\/verify-live-routing\.mjs --api-sha/g)?.length).toBe(2);
      expect(job).toContain("Confirm API revision before authenticated reads");
      expect(job).toContain("Recheck API revision after authenticated reads");
    }
  });

  it("keeps the dedicated merchant owner-review workflow on its protected existing-session path", () => {
    const triggers = merchantWorkflow.match(/^on:\n((?: +.*\n)+)/m)?.[1] ?? "";
    expect(triggers.match(/^ {2}[\w-]+:/gm)).toEqual(["  workflow_dispatch:"]);
    expect(merchantWorkflow).toMatch(/^ {2}verify-existing-merchant-sessions:\n {4}environment: qmaps-merchant-qa-readonly$/m);
    expect(merchantWorkflow).toContain("QMAPS_QA_EXPECTED_API_SHA: ${{ inputs.expected_api_sha }}");
    expect(merchantWorkflow).toContain("QMAPS_QA_MERCHANT_SESSIONS: ${{ secrets.QMAPS_QA_MERCHANT_SESSIONS }}");
    expect(merchantWorkflow).not.toMatch(/QMAPS_QA_\w+_PASSWORD/);
    const required = ["QMAPS_QA_MERCHANT_HANDLE", "QMAPS_QA_MERCHANT_SESSIONS", "QMAPS_QA_PLACE_ID"];
    const guard = required.map(variable => `[ -z "$${variable}" ]`).join(" || ");
    expect(merchantWorkflow).toContain(`if ${guard}; then`);
    const failure = merchantWorkflow.indexOf('echo "existing_merchant_qa_sessions_available=false"\n            exit 1');
    expect(failure).toBeGreaterThan(merchantWorkflow.indexOf(`if ${guard}; then`));
    expect(merchantWorkflow.indexOf("node scripts/verify-owner-reviews-existing-session.mjs")).toBeGreaterThan(failure);
  });
});
