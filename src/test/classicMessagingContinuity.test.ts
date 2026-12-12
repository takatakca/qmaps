import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");

// Existing URLs must keep the Classic account and data source until account
// mapping and history continuity are demonstrated. An available new API alone
// cannot establish continuity for saved Classic links or unread history.
describe("Classic messaging continuity before an explicit cutover", () => {
  it("keeps the existing messaging routes and the Classic merchant route guard", () => {
    const app = source("App.tsx").replace(/\s+/g, " ");
    for (const [path, element] of [
      ["/messages", "<Messages />"],
      ["/messages/new", "<NewMessage />"],
      ["/messages/:id", "<Conversation />"],
      ["/notifications", "<Notifications />"],
      ["/merchant/messages", "<ProtectedMerchantRoute><MerchantMessages /></ProtectedMerchantRoute>"],
      ["/merchant/notifications", "<ProtectedMerchantRoute><MerchantNotifications /></ProtectedMerchantRoute>"],
    ]) {
      expect(app.includes(`path="${path}" element={${element}}`), path).toBe(true);
    }
  });

  it.each([
    ["hooks/useConversations.ts", "conversation_participants"],
    ["hooks/useNotifications.ts", "notifications"],
    ["hooks/useUnreadCounts.ts", "messages"],
    ["pages/NewMessage.tsx", "profiles"],
  ])("keeps %s on the Classic session and data source", (path, table) => {
    const module = source(path);
    expect(/\buseAuth\(/.test(module), "Classic account session").toBe(true);
    expect(module.includes('"@/integrations/supabase/client"'), "Classic data client").toBe(true);
    expect(module.includes(`.from("${table}")`), `Classic ${table} history`).toBe(true);
    expect(/\buseOwnedAccount\(|from\s+"@\/lib\/ownedApi"/.test(module), "independent session or API").toBe(false);
  });
});
