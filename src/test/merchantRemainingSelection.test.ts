import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("QMAPS secondary merchant routes preserve authorized business context", () => {
  for (const name of [
    "MerchantMore", "MerchantOptimization",
    "MerchantSponsored",
  ]) {
    it(`${name} scopes selection to signed-in owner`, () => {
      const code = readFileSync(resolve(process.cwd(), `src/pages/${name}.tsx`), "utf8");
      const owner = name === "MerchantSponsored" ? "ownerId" : "user.id";
      if (name === "MerchantSponsored") {
        expect(code).toContain("<MerchantSponsoredContent key={user.id} ownerId={user.id}");
      }
      expect(code).toContain(`eq("owner_user_id", ${owner})`);
      expect(code).toContain("chooseMerchantBusiness(");
      expect(code).toContain(`getSavedMerchantBusinessId(${owner})`);
    });
  }

  it("keeps both inbox routes scoped through the shared owner selector", () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
    expect(read("src/pages/MerchantMessages.tsx")).toContain('from "./MerchantInbox"');
    expect(read("src/pages/MerchantInbox.tsx")).toContain("OwnedBusinessPanel");
    expect(read("src/components/merchant/OwnedBusinessPanel.tsx")).toContain('.eq("owner_user_id", userId)');
  });

  it("persists explicit switches for service setup and sponsored campaigns", () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
    const services = read("src/pages/MerchantServiceSetup.tsx");
    const panel = read("src/components/merchant/OwnedBusinessPanel.tsx");
    expect(services).toContain("<OwnedBusinessPanel");
    expect(panel).toContain('.eq("owner_user_id", userId)');
    expect(panel).toContain("saveMerchantBusinessId(userId, e.target.value)");
    const sponsored = read("src/pages/MerchantSponsored.tsx");
    expect(sponsored).toContain("saveMerchantBusinessId(ownerId, id)");
    expect(sponsored).toContain("businesses.some((business) => business.id === id)");
  });
});
