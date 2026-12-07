import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { preProcessFile } from "typescript";
import { expect, it } from "vitest";

it("keeps the new independent billing dependency tree free of Classic auth and Supabase", () => {
  const src = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const queue = [resolve(src, "components/account/OwnedBilling.tsx")];
  const visited = new Set<string>();
  while (queue.length) {
    const file = queue.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    for (const dependency of preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles) {
      const name = dependency.fileName;
      expect(name, `Forbidden billing dependency from ${file}`).not.toMatch(/supabase|\/useAuth(?:\.|$)|\/useMerchantSubscription(?:\.|$)|\/merchantSelection(?:\.|$)/i);
      const local = name.startsWith("@/") ? resolve(src, name.slice(2))
        : name.startsWith(".") ? resolve(dirname(file), name) : null;
      if (!local) continue;
      const resolved = [local, ...[".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"].map(extension => local + extension)]
        .find(candidate => existsSync(candidate));
      expect(resolved, `Unresolved local billing import ${name}`).toBeDefined();
      queue.push(resolved!);
    }
  }
  expect(visited).toContain(resolve(src, "lib/ownedApi.ts"));
  expect(visited).toContain(resolve(src, "components/account/OwnedSubscriptionStatus.tsx"));
});
