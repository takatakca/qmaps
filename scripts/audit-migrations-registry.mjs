// Audit du registre des migrations QMAPS — lecture seule, aucun déploiement.
//
// Compare qmaps_private.schema_migrations(filename, applied_at) d'une base
// réelle avec les migrations numérotées du dépôt (server/db/upgrades), et
// rapporte en JSON ce qui manque (à appliquer par apply-upgrades.sh) et ce
// qui est inconnu (appliqué mais absent du dépôt — à expliquer avant tout
// déploiement). Aucune écriture : la session est forcée en lecture seule.
//
// Usage :
//   node scripts/audit-migrations-registry.mjs --container <id docker de la BD>
//   node scripts/audit-migrations-registry.mjs            # psql local via PG*
//
// Codes de sortie : 0 registre conforme, 1 écart détecté, 2 usage/connexion.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

const args = process.argv.slice(2);
let container;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--container" && container === undefined) container = args[++i];
  else {
    console.error("Usage: node scripts/audit-migrations-registry.mjs [--container <id>]");
    process.exit(2);
  }
}
if (container !== undefined && !/^[a-f0-9]{12,64}$/.test(container)) {
  console.error("Identifiant de conteneur Docker invalide.");
  process.exit(2);
}

const expected = readdirSync(new URL("../server/db/upgrades/", import.meta.url))
  .filter(name => /^[0-9]{3}-[a-z0-9.-]+\.sql$/.test(name)).sort();

const sql = "SELECT filename, applied_at FROM qmaps_private.schema_migrations ORDER BY filename";
const psql = ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", sql];
let output;
try {
  output = container === undefined
    ? execFileSync(psql[0], psql.slice(1), {
        encoding: "utf8",
        env: { ...process.env, PGOPTIONS: "-c default_transaction_read_only=on" },
      })
    : execFileSync("docker", [
        "exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on", container,
        ...psql, "-h", "/var/run/postgresql", "-U", "postgres", "-d", "qmaps",
      ], { encoding: "utf8" });
} catch (error) {
  console.error("Lecture du registre impossible : " + (error.stderr || error.message).toString().trim());
  process.exit(2);
}

const applied = output.split("\n").filter(Boolean).map(line => {
  const [filename, appliedAt] = line.split("|");
  return { filename, appliedAt };
});
const appliedNames = new Set(applied.map(row => row.filename));
const missing = expected.filter(name => !appliedNames.has(name));
const unknown = applied.filter(row => !expected.includes(row.filename)).map(row => row.filename);
const report = {
  expectedUpgrades: expected.length,
  appliedRows: applied.length,
  firstApplied: applied[0]?.appliedAt ?? null,
  lastApplied: applied.length ? applied.reduce((a, b) => (a.appliedAt > b.appliedAt ? a : b)).appliedAt : null,
  missing,
  unknown,
  ok: missing.length === 0 && unknown.length === 0,
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
