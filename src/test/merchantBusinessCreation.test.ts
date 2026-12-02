import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("Merchant business creation UX", () => {
  it("routes owners to an actual form rather than creating an invented listing", () => {
    const dashboard = read("src/pages/MerchantDashboard.tsx");
    expect(dashboard).toContain('navigate("/add-business")');
    expect(dashboard).not.toContain('name: "Mon entreprise"');
    expect(dashboard).not.toContain('address: "Montréal, QC"');
    expect(dashboard).not.toContain("is_claimed: true");
  });

  it("returns the confirmed owner to the merchant portal rather than trusting a form toggle", () => {
    const form = read("src/pages/AddBusiness.tsx");
    expect(form).toContain('owner_user_id: relationship === "owner" ? user.id : null');
    expect(form).toContain("const ownListing = receipt.owner_user_id === user.id");
    expect(form).toContain("if (ownListing) saveMerchantBusinessId(user.id, receipt.id)");
    expect(form).toContain('navigate(ownListing ? "/merchant" : "/")');
  });
});
