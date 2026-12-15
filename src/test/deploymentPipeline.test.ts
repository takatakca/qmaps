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
  const publicWorkflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/qmaps-production-readonly.yml"),
    "utf8",
  );
  const merchantWorkflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/qmaps-owner-review-existing-session-readonly.yml"),
    "utf8",
  );

  it("offers only anonymous scopes in the general workflow", () => {
    const options = publicWorkflow.match(/^ {8}options:\n((?: {10}- [\w-]+\n)+)/m)?.[1] ?? "";
    const scopes = Array.from(options.matchAll(/^ {10}- ([\w-]+)$/gm), match => match[1]);
    expect(scopes).toEqual(["public", "claim-receipt", "claim-withdrawal", "owner-editor", "owner-reviews", "ownership-console"]);
    expect(publicWorkflow).not.toMatch(/secrets\b|QMAPS_QA_|verify-authenticated-routing\.mjs|verify-owner-reviews-existing-session\.mjs/);
    expect(publicWorkflow).toMatch(/^on:\n {2}workflow_dispatch:/m);
    expect(publicWorkflow).toContain("contents: read");
    expect(publicWorkflow).toContain("persist-credentials: false");
  });

  it("selects the public route probes and always supplies the deployed API SHA", () => {
    expect(publicWorkflow).toContain("EXPECTED_API_SHA: ${{ inputs.api_sha }}");
    expect(publicWorkflow).toContain('[[ "$EXPECTED_API_SHA" =~ ^[a-f0-9]{40}$ ]]');
    expect(publicWorkflow).toContain('args=(--api-sha "$EXPECTED_API_SHA")');
    expect(publicWorkflow).toContain('args+=(--claim-routes "$PUBLIC_LISTING_ID" --directory-pages)');
    expect(publicWorkflow).toContain('args+=(--subscription-route "$PUBLIC_LISTING_ID")');
    expect(publicWorkflow).toContain('args+=(--claim-receipt-route "$PUBLIC_LISTING_ID")');
    expect(publicWorkflow).toContain('args+=(--claim-withdrawal-route "$PUBLIC_LISTING_ID")');
    expect(publicWorkflow).toContain('args+=(--owner-editor-routes "$PUBLIC_LISTING_ID")');
    expect(publicWorkflow).toContain('args+=(--owner-reviews "$PUBLIC_LISTING_ID")');
    expect(publicWorkflow).toContain('if [[ "$QA_SCOPE" != ownership-console ]]; then');
    expect(publicWorkflow).toContain('args+=(--ownership-console)');
    expect(publicWorkflow).toContain('node scripts/verify-live-routing.mjs "${args[@]}"');
  });

  it("reads the exact expected API SHA both before and after the public route probes", () => {
    const script = readFileSync(resolve(process.cwd(), "scripts/verify-live-routing.mjs"), "utf8");
    expect(script).toContain("await verifyApiRelease(sha, request)");
    expect(script).toMatch(/await readRelease\("avant les contrôles"\)[\s\S]+verifyLiveRouting\(request\)[\s\S]+await readRelease\("après les contrôles"\)/);
    expect(script).toContain("return [...before, ...routes, ...after];");
  });

  it("allows existing merchant sessions only in the dedicated manual workflow", () => {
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
