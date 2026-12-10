import assert from "node:assert/strict";
import { access, readFile, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { bounded, waitFor, withLoopbackChromium } from "./chromium-loopback.mjs";

// Only the disposable CI fixture creator should feed this process. Never take
// credentials on the command line or emit its contents on a pass or a failure.
const [buildDir, stdin, mode, ...extra] = process.argv.slice(2);
assert.ok(stdin === "-" && (mode === undefined || mode === "--approval-receipt-lost") && extra.length === 0,
  "Usage: node scripts/verify-chromium-ownership.mjs dist - [--approval-receipt-lost]");
const loseApprovalReceipt = mode === "--approval-receipt-lost";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const requestUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const role = row => row && typeof row.handle === "string" && /^qa-[a-z0-9_-]{3,37}$/.test(row.handle) &&
  typeof row.password === "string" && (12 <= row.password.length && row.password.length <= 256);
async function collect(chunks, cap) {
  let bytes = 0;
  const data = [];
  for await (const chunk of chunks) {
    bytes += chunk.length;
    if (bytes > cap) throw new Error("Oversized local fixture message");
    data.push(Buffer.from(chunk));
  }
  return Buffer.concat(data);
}
let fixture;
try {
  fixture = JSON.parse(await bounded(collect(process.stdin, 8192), "waiting for disposable fixture", 30_000));
} catch {
  process.stdin.destroy();
  throw new Error("Invalid or unavailable disposable ownership fixture");
}
assert.ok(fixture && fixture.losesApprovalReceipt === loseApprovalReceipt &&
  /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(fixture.apiOrigin) &&
  role(fixture.applicant) && role(fixture.admin) && fixture.applicant.handle !== fixture.admin.handle &&
  uuid.test(fixture.place?.id) && typeof fixture.place?.name === "string" &&
  fixture.place.name.trim().length > 0 && fixture.place.name.length <= 100,
"Invalid loopback fixture metadata");
const dist = await realpath(resolve(buildDir));
await access(join(dist, "index.html"));
const { id, name } = fixture.place;
const publicPath = `/business/${id}?annuaire=qmaps`;
const claimPath = `/compte?fiche=${id}&mode=revendication`;
const managePath = `/compte?onglet=commerces&fiche=${id}&mode=gestion`;
const waitlistPath = `/compte?onglet=attente&fiche=${id}`;
const api = "/api/v1/browser/";
const applicantClaimPath = `${api}places/${id}/claim`;
const claimsPath = api + "console/claims";
const updatedName = `${name} — vérifiée`;
const profilePath = `${api}places/${id}/profile`;
const termsPath = api + "me/publication-terms";
const postsPath = `${api}places/${id}/posts`;
const ownedPlacesPath = api + "me/places";
const settingsPath = `${api}places/${id}/guest-settings`;
const postTitle = `Actualité de recette — ${id.slice(0, 8)}`;
const postBody = "Première actualité publiée par le propriétaire de la fiche de recette.";
let publishedId = null;
let checkingWithdrawal = false;
const postPath = () => publishedId && `${postsPath}/${publishedId}`;
const writeRoutes = new Set([
  `POST ${api}accounts/login`, `POST ${api}accounts/logout`, `POST ${applicantClaimPath}`, `PUT ${profilePath}`,
  `PUT ${termsPath}`, `POST ${postsPath}`,
]);
if (loseApprovalReceipt) writeRoutes.add(`PUT ${settingsPath}`);
const approval = new RegExp(`^${api}console/claims/([0-9a-f-]{36})/approve$`, "i");
const writable = (path, method) => writeRoutes.has(`${method} ${path}`) ||
  (method === "DELETE" && checkingWithdrawal && path === postPath()) ||
  (method === "POST" && uuid.test(approval.exec(path)?.[1] ?? ""));
const receipts = [];
const usedSockets = new WeakSet();
let applicantAttempts = 0;
let applicantFreshSocket = null;
let applicantUpstreamStatus = null;
let applicantKeyEchoed = false;
let applicantAccountQuery;
let lostApplicantReceipt;
let applicantReadAfterTimeout = 0;
let verifiedApplicantAfterTimeout = false;
let verifiedExactApplicantReceipt = false;
let checkingClaimantManagement = false;
let verifiedClaimantManagement = false;
const claimantManagementReply = Promise.withResolvers();
let targetClaim;
let approvalAttempts = 0;
let lostApproval;
let verifiedDecisionAfterLoss = false;
const decisionReply = Promise.withResolvers();
let verifiedQueueAfterLoss = false;
let profileAttempts = 0;
let lostProfileReceipt;
let verifiedProfileAfterLoss = false;
let acceptedTerms = false;
let postAttempts = 0;
let lostPostSession;
let verifiedPostAfterLoss = false;
let guestRead = false;
let withdrawalOwnerSession;
let withdrawalAttempts = 0;
let committedWithdrawal = false;
let lostWithdrawal;
let verifiedWithdrawalAfterLoss = false;
const withdrawalReply = Promise.withResolvers();
let checkingGuestWithdrawal = false;
let verifiedGuestWithdrawal = false;
let settingsAttempts = 0;
const settingsReceipts = [];
let guestWaitlist = null;
function parseFixtureJson(buffer) {
  try { return JSON.parse(buffer); } catch { return undefined; }
}
function hasPublishedPost(output) {
  const posts = parseFixtureJson(output);
  return Array.isArray(posts) && posts.some(post =>
    post?.id === publishedId && post.title === postTitle && post.body === postBody);
}

const mime = new Map([[".html", "text/html"], [".js", "application/javascript"], [".css", "text/css"],
  [".json", "application/json"], [".png", "image/png"], [".svg", "image/svg+xml"], [".woff2", "font/woff2"]]);
function refuse(res, status) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify({ error: "Route de recette indisponible" }));
}
const site = createServer(async (req, res) => {
  try {
    const freshSocket = !usedSockets.has(req.socket);
    usedSockets.add(req.socket);
    // Chromium transparently resends a 408 from a reused HTTP/1.1 socket.
    // Use a fresh connection up to each synthetic 408 so JS sees the status
    // without the proxy swallowing it or silently serving a second write.
    if (loseApprovalReceipt && (!lostApplicantReceipt || (checkingWithdrawal && !lostWithdrawal)))
      res.setHeader("Connection", "close");
    const url = new URL(req.url, "http://127.0.0.1");
    const path = url.pathname;
    const read = ["GET", "HEAD"].includes(req.method);
    if (path.startsWith(api)) {
      if (!read && !writable(path, req.method)) return refuse(res, 405);
      if (!read && req.headers.origin !== `http://127.0.0.1:${site.address().port}`) return refuse(res, 403);
      const claimId = req.method === "POST" ? approval.exec(path)?.[1] : undefined;
      const account = url.searchParams.get("account");
      const afterLostApplicant = lostApplicantReceipt;
      const checkClaimantManagement = checkingClaimantManagement;
      const afterLostApproval = lostApproval;
      const afterLostProfile = lostProfileReceipt;
      const afterLostPost = lostPostSession;
      const afterLostWithdrawal = lostWithdrawal;
      const checkGuestWithdrawal = checkingGuestWithdrawal;
      const exactPost = path === postPath();
      const previousSettings = settingsReceipts.at(-1);
      if (claimId) {
        if (claimId !== targetClaim?.id || url.search !== targetClaim.search) return refuse(res, 403);
        approvalAttempts++;
      }
      const headers = { origin: "https://qmaps.ca" }; // Local test adapter only, not a change to the production origin gate.
      for (const key of ["cookie", "content-type"]) if (req.headers[key]) headers[key] = req.headers[key];
      const body = read ? undefined : await collect(req, 128_000);
      if (exactPost && req.method === "DELETE") {
        withdrawalAttempts++;
        if (!withdrawalOwnerSession || headers.cookie !== withdrawalOwnerSession || url.search !== applicantAccountQuery || body.length)
          return refuse(res, 403);
      }
      const applicantPost = path === applicantClaimPath && req.method === "POST";
      const applicantRead = path === applicantClaimPath && req.method === "GET" && afterLostApplicant &&
        headers.cookie === afterLostApplicant.session && url.search === afterLostApplicant.query;
      const applicantExactRead = path === applicantClaimPath + "/receipt" && req.method === "GET" && afterLostApplicant &&
        headers.cookie === afterLostApplicant.session && url.search === afterLostApplicant.query + "&requestId=" + afterLostApplicant.requestId;
      if (applicantPost && ++applicantAttempts === 1) applicantFreshSocket = freshSocket;
      if (applicantRead) applicantReadAfterTimeout++;
      if (path === profilePath && req.method === "PUT") profileAttempts++;
      if (path === postsPath && req.method === "POST") postAttempts++;
      const setting = path === settingsPath && req.method === "PUT" ? parseFixtureJson(body) : undefined;
      if (path === settingsPath && req.method === "PUT") {
        const expectedWaitlist = [true, false][settingsAttempts++];
        if (typeof expectedWaitlist !== "boolean" || setting?.waitlist !== expectedWaitlist ||
            setting.reservations !== true || setting.waitlist_only !== true || !headers.cookie || !uuid.test(account ?? "") ||
            url.search !== `?account=${account}`) return refuse(res, 422);
      }
      const upstream = await fetch(fixture.apiOrigin + path.slice(4) + url.search, {
        method: req.method, headers, body, redirect: "error", signal: AbortSignal.timeout(8_000),
      });
      if (applicantPost && applicantUpstreamStatus === null) applicantUpstreamStatus = upstream.status;
      const output = upstream.body ? await collect(upstream.body, 2_000_000) : undefined;
      const responseHeaders = { "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" };
      const cookies = upstream.headers.getSetCookie();
      if (cookies.length) responseHeaders["set-cookie"] = cookies;
      if (!read) receipts.push({ path, method: req.method, status: upstream.status });
      if (applicantExactRead && upstream.status === 200) {
        const receipt = parseFixtureJson(output);
        verifiedExactApplicantReceipt = receipt?.status === "pending" && receipt?.requestId === afterLostApplicant.requestId;
      }
      // Examine only replies about the synthetic listing, never authentication bodies.
      if (path === applicantClaimPath && upstream.status === 200) {
        const claim = parseFixtureJson(output);
        const scopedApplicantPost = applicantPost && headers.cookie && uuid.test(account ?? "") &&
          url.search === `?account=${account}`;
        if (claim?.status === "pending") {
          if (scopedApplicantPost) applicantAccountQuery ??= url.search;
          if (loseApprovalReceipt && scopedApplicantPost && !lostApplicantReceipt) {
            const requestId = parseFixtureJson(body)?.requestId;
            applicantKeyEchoed = typeof requestId === "string" && requestId.length === 36 &&
              requestUuid.test(requestId) && claim.requestId === requestId;
            if (applicantKeyEchoed) {
              lostApplicantReceipt = { session: headers.cookie, query: url.search, requestId };
              return refuse(res, 408);
            }
          }
          if (applicantRead) verifiedApplicantAfterTimeout = true;
        }
        if (checkClaimantManagement && req.method === "GET" && headers.cookie && url.search === applicantAccountQuery &&
            claim?.status === "approved" && claim.managementAvailable === true) {
          verifiedClaimantManagement = true;
          // A historical approval must not expose the CTA before the scoped read confirms current management.
          await bounded(claimantManagementReply.promise, "release the synthetic claimant's management receipt", 10_000);
        }
      }
      if (path === claimsPath && req.method === "GET" && uuid.test(account ?? "") &&
          url.search === `?account=${account}` && upstream.status === 200) {
        const queue = parseFixtureJson(output);
        if (Array.isArray(queue)) {
          const row = queue.find(claim => claim?.placeId === id);
          if (!targetClaim && uuid.test(row?.id ?? "")) targetClaim = { id: row.id, search: url.search };
          if (afterLostApproval && url.search === afterLostApproval.query &&
              headers.cookie === afterLostApproval.session && !row &&
              queue.every(claim => claim?.id !== afterLostApproval.id)) verifiedQueueAfterLoss = true;
        }
      }
      if (loseApprovalReceipt && !lostApproval && claimId && headers.cookie &&
          upstream.status === 200 && parseFixtureJson(output)?.status === "approved") {
        lostApproval = { id: claimId, query: url.search, session: headers.cookie };
        return refuse(res, 503);
      }
      if (afterLostApproval && path === `${claimsPath}/${afterLostApproval.id}` && req.method === "GET" &&
          url.search === afterLostApproval.query && headers.cookie === afterLostApproval.session && upstream.status === 200) {
        const decision = parseFixtureJson(output);
        if (decision?.id === afterLostApproval.id && decision.status === "approved" &&
            decision.decidedByViewer === true && decision.attributionConfirmed === true) {
          verifiedDecisionAfterLoss = true;
          // Let Chromium prove it does not display success while this exact receipt is still in transit.
          await bounded(decisionReply.promise, "release the synthetic claim receipt", 10_000);
        }
      }
      if (loseApprovalReceipt && path === profilePath && upstream.status === 200) {
        const profile = parseFixtureJson(output);
        if (req.method === "PUT" && !lostProfileReceipt && headers.cookie &&
            uuid.test(account ?? "") && url.search === `?account=${account}`) {
          const sent = parseFixtureJson(body);
          if (sent?.name === updatedName && sent.expected?.name === name && typeof sent.description === "string" &&
              profile?.id === id && profile.name === updatedName &&
              (profile.description === null || typeof profile.description === "string") &&
              (profile.description ?? "") === sent.description) {
            lostProfileReceipt = { session: headers.cookie, query: url.search, description: profile.description };
            return refuse(res, 503);
          }
        }
        if (req.method === "GET" && afterLostProfile && headers.cookie === afterLostProfile.session &&
            url.search === afterLostProfile.query && profile?.id === id && profile.name === updatedName &&
            profile.description === afterLostProfile.description) verifiedProfileAfterLoss = true;
      }
      if (path === termsPath && req.method === "PUT" && upstream.status === 200) {
        const version = parseFixtureJson(body)?.version;
        const response = parseFixtureJson(output);
        acceptedTerms = typeof version === "string" && version.length > 0 &&
          response?.version === version && response.accepted === true;
      }
      if (path === postsPath && req.method === "POST" && upstream.status === 201) {
        const response = parseFixtureJson(output);
        if (typeof response?.id === "string" && uuid.test(response.id) && response.title === postTitle) {
          publishedId = response.id;
          if (loseApprovalReceipt) {
            const sent = parseFixtureJson(body);
            if (typeof sent?.requestId === "string" && requestUuid.test(sent.requestId) && sent.requestId === publishedId &&
                sent.title === postTitle && sent.body === postBody && headers.cookie &&
                uuid.test(account ?? "") && url.search === `?account=${account}`) {
              lostPostSession = headers.cookie;
              return refuse(res, 503);
            }
          }
        }
      }
      if (path === postsPath && req.method === "GET" && publishedId && upstream.status === 200) {
        if (afterLostPost && headers.cookie === afterLostPost && hasPublishedPost(output)) verifiedPostAfterLoss = true;
        if (!headers.cookie) {
          guestRead = hasPublishedPost(output);
          if (checkGuestWithdrawal) {
            const rows = parseFixtureJson(output);
            verifiedGuestWithdrawal = Array.isArray(rows) && rows.every(row => row?.id !== publishedId);
          }
        }
      }
      if (checkingWithdrawal && path === ownedPlacesPath && req.method === "GET" && upstream.status === 200 &&
          headers.cookie && url.search === applicantAccountQuery) {
        const catalogue = parseFixtureJson(output);
        if (Array.isArray(catalogue) && catalogue.some(row => row?.id === id && row.owner_post_withdrawal_available === true))
          withdrawalOwnerSession = headers.cookie;
      }
      if (exactPost && upstream.status === 200) {
        const receipt = parseFixtureJson(output);
        if (receipt?.id === publishedId && receipt.placeId === id && receipt.status === "withdrawn") {
          if (req.method === "DELETE") {
            committedWithdrawal = true;
            if (loseApprovalReceipt && !lostWithdrawal) {
              lostWithdrawal = { session: headers.cookie, query: url.search, freshSocket };
              return refuse(res, 408);
            }
          }
          if (req.method === "GET" && afterLostWithdrawal && headers.cookie === afterLostWithdrawal.session &&
              url.search === afterLostWithdrawal.query) {
            verifiedWithdrawalAfterLoss = true;
            await bounded(withdrawalReply.promise, "release the exact synthetic withdrawal receipt", 10_000);
          }
        }
      }
      if (setting && upstream.status === 204) settingsReceipts.push({
        waitlist: setting.waitlist, session: headers.cookie, readBack: false,
      });
      if (path === settingsPath && req.method === "GET" && previousSettings && upstream.status === 200) {
        const actual = parseFixtureJson(output);
        if (actual?.reservations === true && actual.waitlist === previousSettings.waitlist) {
          if (headers.cookie === previousSettings.session) previousSettings.readBack = true;
          if (!headers.cookie) guestWaitlist = actual.waitlist;
        }
      }
      res.writeHead(upstream.status, responseHeaders);
      return res.end(output);
    }
    if (!read || path.startsWith("/api/") || path.startsWith("/qmaps-api/")) return refuse(res, 404);
    const shell = path === "/" || path === "/compte" || path === "/console" || path === `/business/${id}`;
    const candidate = shell ? join(dist, "index.html") : resolve(dist, "." + decodeURIComponent(path));
    if (!candidate.startsWith(dist + sep)) return refuse(res, 404);
    const file = await realpath(candidate);
    if (!file.startsWith(dist + sep)) return refuse(res, 404);
    const body = await readFile(file);
    res.writeHead(200, { "content-type": mime.get(extname(file)) ?? "application/octet-stream" });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (error) {
    refuse(res, error.code === "ENOENT" || error.code === "EISDIR" ? 404 : 502);
  }
});

await withLoopbackChromium(site, async ({ origin, cdp, evaluate }) => {
  const literal = JSON.stringify;
  const find = selector => `document.querySelector(${literal(selector)})`;
  const button = (label, base = "document") => `[...(${base}).querySelectorAll('button')].find(node => node.textContent.trim() === ${literal(label)})`;
  const exists = expr => evaluate(`Boolean(${expr})`);
  const text = label => evaluate(`Boolean(document.body?.innerText.includes(${literal(label)}))`);
  const goto = path => cdp.call("Page.navigate", { url: origin + path });
  async function click(expr, label) {
    await waitFor(label, () => evaluate(`(() => { const control = ${expr}; if (!control || control.disabled) return false;
       control.click(); return true; })()`));
  }
  async function type(selector, value) {
    await waitFor(`editable ${selector}`, () => evaluate(`(() => { const field = ${find(selector)};
      if (!field || field.disabled) return false; field.focus(); field.select(); return true; })()`));
    await cdp.call("Input.insertText", { text: value });
  }
  async function login(account) {
    await type("#q-handle", account.handle);
    await type("#q-pass", account.password);
    await click(button("Se connecter"), "sign-in control");
    await waitFor("authenticated account session", () => exists(button("Se déconnecter")));
  }
  async function logout() {
    await click(button("Se déconnecter"), "sign-out control");
    await waitFor("guest login form", () => exists(find("#q-handle")));
    // Start the next role without any state inherited from the previous account.
    await cdp.call("Network.clearBrowserCookies");
    await cdp.call("Storage.clearDataForOrigin", { origin, storageTypes: "all" });
  }

  await goto(publicPath);
  const claimLink = find(`a[href="${claimPath}"]`);
  await click(claimLink, "public claim entry");
  await login(fixture.applicant);
  await type("#claim-contact-name", "Demandeur synthétique");
  await type("#claim-email", "qmaps-ownership@example.invalid");
  await type("#claim-message", "Recette locale de vérification de la gestion de cette fiche.");
  await click(button("Envoyer la demande"), "submit claim");
  const pendingMessage = "Votre demande est en cours de vérification.";
  if (loseApprovalReceipt) {
    try {
      await waitFor("fresh account-scoped receipt confirms the exact submission after the response is lost", async () =>
        verifiedExactApplicantReceipt && verifiedApplicantAfterTimeout && await text(pendingMessage) &&
        !await text("Ce nouvel envoi n’a pas pu être confirmé."));
    } catch (error) {
      throw new Error(`${error.message} (posts=${applicantAttempts}, freshSocket=${applicantFreshSocket}, ` +
        `upstreamStatus=${applicantUpstreamStatus}, exactKeyEcho=${applicantKeyEchoed}, injected408=${Boolean(lostApplicantReceipt)}, ` +
        `scopedReads=${applicantReadAfterTimeout}, pendingRead=${verifiedApplicantAfterTimeout}, exactReceipt=${verifiedExactApplicantReceipt})`, { cause: error });
    }
    assert.equal(applicantFreshSocket, true, "The injected 408 must be sent on a fresh Chromium connection");
  } else {
    await waitFor("pending ownership receipt", () => text(pendingMessage));
  }
  await goto("/console");
  await waitFor("claimant refused admin access", () => text("Accès propriétaire requis."));
  await logout();

  await goto("/console");
  await login(fixture.admin);
  await waitFor("real admin console", () => text("Demandes de gestion des fiches"));
  const requestRow = `([...document.querySelectorAll('li')].find(row =>
    row.querySelector(${literal(`a[href="${publicPath}"]`)})?.textContent === ${literal(name)}))`;
  await click(button("Examiner la demande", requestRow + " ?? document.createElement('span')"), "selected claim review");
  const confirm = button("Confirmer l’attribution", requestRow + " ?? document.createElement('span')");
  await waitFor("approval requires an explicit confirmation", () => evaluate(`${confirm}?.disabled === true`));
  await click(`(${requestRow})?.querySelector('input[type="checkbox"]')`, "verify that the claimant represents this business");
  await click(confirm, "approve the exact synthetic claim");
  const approvedMessage = "Demande approuvée. La fiche a été attribuée.";
  if (loseApprovalReceipt) {
    await waitFor("fresh account-scoped claim detail confirms the viewer's exact attribution", () => verifiedDecisionAfterLoss);
    try {
      assert.equal(await text(approvedMessage), false, "The claims queue alone must not confirm an attribution");
    } finally {
      decisionReply.resolve();
    }
    await waitFor("the UI confirms the attribution only after reading the exact receipt", () => text(approvedMessage));
    await waitFor("fresh account-scoped claim queue no longer lists the synthetic request", async () =>
      lostApproval && verifiedQueueAfterLoss && !(await exists(requestRow)));
  } else {
    await waitFor("approved claim receipt", () => text(approvedMessage));
  }
  await logout();

  checkingClaimantManagement = true;
  await goto(claimPath);
  await login(fixture.applicant);
  const manageLink = find(`a[href="${managePath}"]`);
  await waitFor("fresh claimant status confirms current management for the exact account and listing", () => verifiedClaimantManagement);
  try {
    assert.equal(await exists(manageLink), false, "The management link must wait for current management confirmation");
  } finally {
    checkingClaimantManagement = false;
    claimantManagementReply.resolve();
  }
  await waitFor("claimant sees approved access", () => text("Votre demande a été approuvée."));
  await waitFor("claimant sees the management CTA", () => evaluate(`${manageLink}?.textContent.trim() === 'Gérer cette fiche'`));
  await click(manageLink, "approved link to the exact listing editor");
  await waitFor("exact owned listing management destination", () => evaluate(`location.pathname + location.search === ${literal(managePath)}`));
  await type("#owned-profile-name", updatedName);
  await click(button("Enregistrer les modifications"), "save owned listing profile");
  if (loseApprovalReceipt) {
    await waitFor("same-session profile read confirms the exact listing after the lost receipt", async () =>
      verifiedProfileAfterLoss && await evaluate(`(${find("#owned-profile-name")}?.form)
        ?.querySelector('[role="status"]')?.textContent === 'Fiche enregistrée.'
        && ${find("#owned-profile-name")}?.value === ${literal(updatedName)}`));
  } else {
    await waitFor("owned profile write receipt", () => text("Fiche enregistrée."));
  }

  await waitFor("the synthetic listing has no published posts", () => text("Aucune actualité publiée."));
  const termsButton = button("J’accepte les conditions de publication");
  await click(termsButton, "accept publication terms as the new owner");
  await waitFor("the terms receipt is confirmed and the controls are dismissed", async () =>
    acceptedTerms && !(await exists(termsButton)));
  await type("#post-title", postTitle);
  await type("#post-body", postBody);
  const postForm = `(${find("#post-title")})?.form ?? document.createElement('form')`;
  await click(button("Publier", postForm), "submit first publication on the claimed listing");
  if (loseApprovalReceipt) {
    await waitFor("browser confirms the post after reading the same UUID under the same session", async () =>
      verifiedPostAfterLoss && await evaluate(`(${postForm}).querySelector('[role="status"]')?.textContent === 'Actualité publiée'
        && ${find("#post-title")}?.value === '' && ${find("#post-body")}?.value === ''`));
  } else {
    await waitFor("the exact publication receipt", async () => !!publishedId && await text("Actualité publiée"));
  }
  await waitFor("the owner sees the confirmed post", () => evaluate(`
    [...document.querySelectorAll('h3')].some(node => node.textContent === ${literal(postTitle)})`));

  const waitlistLink = `([...document.querySelectorAll('a')].find(link =>
    link.getAttribute('href') === ${literal(waitlistPath)} && link.textContent.trim() === 'Joindre la liste d’attente'))`;
  if (loseApprovalReceipt) {
    const openWaitlist = "Activer la liste d’attente";
    const closeWaitlist = "Désactiver la liste d’attente";
    await waitFor("closed intake before the owner opts in", () => text("La liste d’attente est fermée."));
    await click(button(openWaitlist), "activate waitlist intake on this exact listing");
    await waitFor("owner confirms intake open and reservations unchanged", async () =>
      settingsReceipts[0]?.readBack && await text("La liste d’attente est ouverte."));
    await logout();
    await goto(publicPath);
    await waitFor("the guest sees the waitlist link for this exact listing", async () =>
      guestWaitlist === true && await exists(waitlistLink));

    await goto(managePath);
    await login(fixture.applicant);
    await click(button(closeWaitlist), "deactivate waitlist intake without changing reservations");
    await waitFor("owner confirms intake closed and reservations unchanged", async () =>
      settingsReceipts[1]?.readBack && await text("La liste d’attente est fermée."));
  }

  await logout();
  await goto(publicPath);
  await waitFor("guest reads the exact updated listing", () => evaluate(`document.querySelector('h1')?.textContent === ${literal(updatedName)}`));
  const guestPost = `([...document.querySelectorAll('article')].some(post => {
      const section = post.closest('section');
      return section?.querySelector('h2')?.textContent === 'Actualités du commerce' &&
        post.querySelector('h3')?.textContent === ${literal(postTitle)} &&
        post.querySelector('p')?.textContent === ${literal(postBody)};
    }))`;
  await waitFor("guest reads the same published post without a session", async () => guestRead && await evaluate(guestPost));
  if (loseApprovalReceipt) {
    await waitFor("a fresh guest read confirms the listing no longer offers waitlist intake", async () =>
      guestWaitlist === false && !(await exists(waitlistLink)));
    assert.equal(settingsAttempts, 2, "Only the two explicit waitlist changes may reach the synthetic API");
  }

  // Keep the nominal publication intact for the separate backup/restore drill.
  if (loseApprovalReceipt) {
    checkingWithdrawal = true;
    await goto(managePath);
    await login(fixture.applicant);
    await waitFor("the claimed listing advertises withdrawal for the exact account", () => withdrawalOwnerSession);
    const ownerPost = `([...document.querySelectorAll('h3')].find(heading => heading.textContent === ${literal(postTitle)} &&
      heading.parentElement.querySelector('p')?.textContent === ${literal(postBody)})?.parentElement ?? document.createElement('span'))`;
    await click(button("Retirer l’actualité", ownerPost), "choose to withdraw the exact synthetic bulletin");
    const withdrawalConfirm = button("Confirmer le retrait", ownerPost);
    await waitFor("withdrawal requires a separate confirmation for the selected post", () => exists(withdrawalConfirm));
    assert.equal(withdrawalAttempts, 0, "Opening confirmation must not send a withdrawal");
    site.closeIdleConnections();
    await click(withdrawalConfirm, "explicitly confirm withdrawal of the exact synthetic bulletin");
    const withdrawalMessage = "Actualité retirée de la fiche publique.";
    await waitFor("account-scoped exact post read confirms the withdrawal after a lost response", () => verifiedWithdrawalAfterLoss);
    try {
      assert.equal(lostWithdrawal?.freshSocket, true, "The injected withdrawal 408 must use a fresh Chromium connection");
      assert.equal(await text(withdrawalMessage), false, "Withdrawal cannot be confirmed before its exact private receipt arrives");
    } finally {
      withdrawalReply.resolve();
    }
    await waitFor("the owner sees a confirmed withdrawal", async () => committedWithdrawal && await text(withdrawalMessage));
    await logout();
    checkingGuestWithdrawal = true;
    await goto(publicPath);
    await waitFor("a fresh anonymous feed no longer has the withdrawn bulletin while the listing remains public", async () =>
      verifiedGuestWithdrawal && await evaluate(`document.querySelector('h1')?.textContent === ${literal(updatedName)} && !${guestPost}`));
  }

  assert.equal(cdp.writes(), 0, "Unexpected browser write attempted");
  assert.equal(receipts.filter(event => event.path === applicantClaimPath && event.status === 200).length, 1);
  if (loseApprovalReceipt) assert.equal(applicantAttempts, 1, "Only one submission may reach the synthetic API");
  assert.equal(approvalAttempts, 1, "Only one approval request may reach the synthetic API");
  assert.equal(receipts.filter(event => approval.test(event.path) && event.status === 200).length, 1);
  assert.equal(receipts.filter(event => event.path === profilePath && event.status === 200).length, 1);
  if (loseApprovalReceipt) assert.equal(profileAttempts, 1, "Only one profile save may reach the synthetic API");
  assert.deepEqual(receipts.filter(event => event.path === termsPath),
    [{ path: termsPath, method: "PUT", status: 200 }]);
  assert.deepEqual(receipts.filter(event => event.path === postsPath),
    [{ path: postsPath, method: "POST", status: 201 }]);
  if (loseApprovalReceipt) assert.equal(postAttempts, 1, "Only one publication request may reach the synthetic API");
  assert.equal(withdrawalAttempts, loseApprovalReceipt ? 1 : 0, "Only the recovery scenario withdraws its synthetic bulletin");
  assert.deepEqual(receipts.filter(event => event.path === postPath()),
    loseApprovalReceipt ? [{ path: postPath(), method: "DELETE", status: 200 }] : []);
  console.log("Chromium ownership smoke passed: claimant, admin approval, exact owner editor and guest read");
  console.log("Chromium claimant management passed: current ownership confirmed before showing the exact management link");
  if (loseApprovalReceipt) console.log("Chromium claim submission recovery passed: private exact receipt and account-scoped pending read after 408 without replay");
  if (loseApprovalReceipt) console.log("Chromium recovery smoke passed: exact claim decision receipt, account-scoped queue refresh, no resubmission");
  if (loseApprovalReceipt) console.log("Chromium profile recovery passed: exact account-scoped read after lost save receipt without replay");
  console.log("Chromium publication smoke passed: confirmed terms, first owner post, same post read as guest");
  if (loseApprovalReceipt) console.log("Chromium post recovery passed: matched publication UUID after lost receipt");
  if (loseApprovalReceipt) console.log("Chromium withdrawal passed: one owner withdrawal, same bulletin absent on a fresh guest read");
  if (loseApprovalReceipt) console.log("Chromium withdrawal recovery passed: account-scoped exact receipt after 408 without replay");
  if (loseApprovalReceipt) console.log("Chromium waitlist intake passed: owner toggled intake, preserved reservations and verified the guest link");
}, { writable });
