import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { verifyDisposableRoutingStack } from "./disposable-routing-stack.mjs";

const sha = /^[0-9a-f]{40}$/;
const containerId = /^[0-9a-f]{64}$/;
const imageId = /^sha256:[0-9a-f]{64}$/;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

// Match the actual COPY destinations in server/Dockerfile and Dockerfile.db.
export function copiedPaths(path) {
  if (/^server\/(?:[^/]+\.mjs|package[^/]*\.json)$/.test(path)) return [["api", "/app/" + path.slice(7)]];
  if (/^supabase\/functions\/_shared\/stripe-billing-(?:core|policy)\.mjs$/.test(path)) return [["api", "/" + path]];
  if (/^(?:supabase\/migrations|ops\/self-host|server\/db)\//.test(path)) {
    const targets = [["migrator", "/opt/qmaps/" + path]];
    if (path === "server/db/90-qmaps.sh") targets.push(["migrator", "/docker-entrypoint-initdb.d/90-qmaps.sh"]);
    return targets;
  }
  return [];
}

export function gitPayload(revision, root = process.cwd()) {
  if (!sha.test(revision)) throw new Error("A complete QMAPS candidate revision is required");
  const git = (args, encoding) => execFileSync("git", ["-C", root, ...args], {
    encoding, maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
  });
  if (git(["rev-parse", "--verify", "HEAD"], "utf8").trim() !== revision)
    throw new Error("The candidate revision does not match the checkout");
  const tree = git(["ls-tree", "-rz", "--full-tree", revision, "--", "server", "supabase/migrations", "supabase/functions/_shared", "ops/self-host"], "utf8");
  const groups = { api: new Map(), migrator: new Map() };
  for (const row of tree.split("\0").filter(Boolean)) {
    const tab = row.indexOf("\t");
    const path = row.slice(tab + 1);
    const targets = copiedPaths(path);
    if (targets.length === 0) continue;
    const [mode, type, object] = row.slice(0, tab).split(" ");
    if (!["100644", "100755"].includes(mode) || type !== "blob" || !sha.test(object))
      throw new Error("The candidate contains an unsupported runtime input");
    const hash = digest(git(["cat-file", "blob", object]));
    for (const [component, destination] of targets) groups[component].set(destination, hash);
  }
  if (!groups.api.size || !groups.migrator.size) throw new Error("The candidate payload is incomplete");
  return groups;
}

export function parseInstalledPayload(output) {
  const records = new Map();
  for (const row of output.trimEnd().split("\n").filter(Boolean)) {
    const parsed = /^([0-9a-f]{64})  (\/[A-Za-z0-9_./-]+)$/.exec(row);
    if (!parsed || records.has(parsed[2])) throw new Error("An invalid runtime input manifest was returned");
    records.set(parsed[2], parsed[1]);
  }
  return records;
}

export function comparePayload(component, wanted, found) {
  const missing = [...wanted.keys()].filter(path => !found.has(path)).length;
  const extra = [...found.keys()].filter(path => !wanted.has(path)).length;
  const changed = [...wanted].filter(([path, hash]) => found.has(path) && found.get(path) !== hash).length;
  if (missing || extra || changed) throw new Error(`${component} payload differs from approved Git bytes (missing ${missing}, extra ${extra}, changed ${changed})`);
  const canonical = [...wanted.keys()].sort().map(path => `${path}\t${wanted.get(path)}\n`).join("");
  return { files: wanted.size, versioned_payload_sha256: digest(canonical) };
}

const hashFiles = `xargs -0 sh -ec 'for path do
  { test -f "$path" && ! test -L "$path"; } || exit 81
  sha256sum "$path"
done' sh`;
const apiFiles = `{ test -d /app && test -d /supabase/functions/_shared || exit 82
find /app -maxdepth 1 \\( -name '*.mjs' -o -name 'package*.json' \\) -print0
find /supabase/functions/_shared -maxdepth 1 ! -type d -print0
} | ${hashFiles}`;
const migratorFiles = `{ for path in /opt/qmaps/supabase/migrations /opt/qmaps/ops/self-host /opt/qmaps/server/db; do
  test -d "$path" || exit 82
  find "$path" ! -type d -print0
done
printf '/docker-entrypoint-initdb.d/90-qmaps.sh\\0'; } | ${hashFiles}`;

function receipt(revision, [apiContainer, dbContainer, migrateContainer, ...extra]) {
  if (!containerId.test(migrateContainer ?? "") || extra.length)
    throw new Error("The three disposable Compose containers are required");
  const wanted = gitPayload(revision);
  const { docker } = verifyDisposableRoutingStack(apiContainer, dbContainer);
  // Never read or log process environment, database files, or raw command errors.
  function checked(args) {
    try { return docker(args); }
    catch { throw new Error("Could not read the disposable image inputs"); }
  }
  const labels = id => JSON.parse(checked(["inspect", "--type", "container", "--format", "{{json .Config.Labels}}", id]));
  const migrateLabels = labels(migrateContainer);
  if (migrateLabels?.["ca.qmaps.qa.disposable"] !== "authenticated-routing" ||
      migrateLabels["com.docker.compose.service"] !== "qmaps-migrate" ||
      migrateLabels["com.docker.compose.project"] !== labels(apiContainer)["com.docker.compose.project"])
    throw new Error("The migrator is not part of the same disposable Compose stack");
  const image = id => checked(["inspect", "--type", "container", "--format", "{{.Image}}", id]).trim();
  const apiImage = image(apiContainer), migrateImage = image(migrateContainer);
  if (!imageId.test(apiImage) || !imageId.test(migrateImage)) throw new Error("Expected immutable disposable image IDs");
  const api = parseInstalledPayload(checked(["exec", apiContainer, "sh", "-ec", apiFiles]));
  // The migration container has exited. Read the exact image it used without
  // starting PostgreSQL, mounting its volume, inheriting credentials, or allowing network.
  const migrator = parseInstalledPayload(checked(["run", "--rm", "--network", "none", "--read-only",
    "--tmpfs", "/var/lib/postgresql/data:ro,size=1m", "--entrypoint", "sh", migrateImage, "-ec", migratorFiles]));
  return { scope: "disposable-ci-versioned-files-not-production", candidate_sha: revision,
    api: { local_image_id: apiImage, ...comparePayload("API", wanted.api, api) },
    migrator: { local_image_id: migrateImage, ...comparePayload("Migrator", wanted.migrator, migrator) } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(receipt(process.env.SOURCE_COMMIT, process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
