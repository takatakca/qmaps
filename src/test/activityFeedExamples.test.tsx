import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useActivityFeed } from "@/hooks/useActivityFeed";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/geo", () => ({ getCurrentPosition: vi.fn(async () => ({ latitude: 45.5, longitude: -73.5 })) }));

const name = "QMAPS Démo — Bistro de nuit";
const demo = { id: "a9bf0001-0000-4000-8000-000000000001", name, latitude: 45.5, longitude: -73.5 };
const real = { ...demo, id: "f23b3330-5da6-4c5d-920d-23423c9730aa" };
const created_at = "2026-11-30T00:00:00Z";

function recent(rows: unknown[]) {
  return { order: () => ({ limit: () => ({ abortSignal: async () => ({ data: rows }) }) }) };
}

describe("public activity feed", () => {
  it("omits seeded businesses and their activity without suppressing real businesses by name", async () => {
    from.mockImplementation((table: string) => ({
      select: () => {
        if (table === "profiles") return { in: () => ({ abortSignal: async () => ({ data: [] }) }) };
        if (table === "businesses") return recent([demo, real].map((b) => ({ ...b, created_at })));
        if (table === "reviews" || table === "business_photos") return recent([demo, real].map((b) => ({
          id: b.id, business_id: b.id, businesses: b, user_id: "synthetic-user", created_at,
        })));
        throw new Error("Unexpected test table");
      },
    }));
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    function Probe() {
      const { all, nearby, loading } = useActivityFeed();
      return <output>{JSON.stringify({
        loading,
        all: all.map(({ type, business_id }) => [type, business_id]),
        nearby: nearby.map(({ business_id }) => business_id),
      })}</output>;
    }
    try {
      await act(async () => root.render(<Probe />));
      expect(JSON.parse(host.textContent ?? "{}")).toEqual({
        loading: false,
        all: [["review", real.id], ["photo", real.id], ["business", real.id]],
        nearby: [real.id, real.id, real.id],
      });
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
