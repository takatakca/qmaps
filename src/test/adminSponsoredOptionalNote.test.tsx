import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminSponsored from "@/pages/admin/AdminSponsored";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://classic.example.test", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fixture.fetch },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: fixture.toast }));
vi.mock("@/hooks/useSponsoredCampaigns", () => ({ useSponsoredCampaignMetrics: () => ({ loading: true }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

const savedNote = "En attente des nouveaux visuels.";
const revision = "2026-11-28T12:00:00.654321+00:00";
const campaign = {
  id: "qa-campaign", business_id: "qa-business", user_id: "qa-merchant", status: "pending_review",
  placement: "all", headline: "Campagne de recette", admin_note: savedNote as string | null,
  created_at: revision, updated_at: revision,
  business: { id: "qa-business", name: "Commerce de recette", city: "Laval", is_active: true, is_claimed: true },
};
type Patch = { status: string; reviewed_by: string; reviewed_at: string; admin_note?: string | null };
let stored: typeof campaign;
let patches: Patch[];
let preserveNoteOnWrite: boolean;
let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  stored = { ...campaign };
  patches = [];
  preserveNoteOnWrite = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixture.fetch.mockImplementation(async (address: string, options: RequestInit) => {
    const url = new URL(address);
    expect(url.pathname).toBe("/rest/v1/sponsored_campaigns");
    const status = url.searchParams.get("status");
    if (options.method === "GET") {
      return Response.json(!status || status === "eq." + stored.status ? [stored] : []);
    }
    expect(options.method).toBe("PATCH");
    expect(url.searchParams.get("id")).toBe("eq." + campaign.id);
    expect(url.searchParams.get("updated_at")).toBe("eq." + revision);
    expect(status).toBe("eq." + stored.status);
    const patch = JSON.parse(String(options.body)) as Patch;
    patches.push(patch);
    const storedNote = preserveNoteOnWrite ? stored.admin_note : patch.admin_note;
    stored = { ...stored, ...patch, admin_note: storedNote === undefined ? stored.admin_note : storedNote };
    return Response.json({ id: stored.id, status: stored.status, admin_note: stored.admin_note, reviewed_by: patch.reviewed_by });
  });
  await act(async () => root.render(<AdminSponsored />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const noteField = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
async function editNote(note: string) {
  const field = noteField();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, note);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(label: string) {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

describe("Classic sponsored campaign optional moderation note", () => {
  it.each(["", "   "])("clears the stored optional note when pausing the campaign with %j as the draft", async draft => {
    expect(noteField()).toHaveValue(savedNote);
    await editNote(draft);
    expect(noteField()).toHaveValue(draft);
    await choose("Mettre en pause");

    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Campagne en pause", description: "Note administrative effacée." });
    expect(stored.admin_note).toBeNull();
    expect(patches).toEqual([expect.objectContaining({ status: "paused", admin_note: null })]);
    await choose("En pause");
    expect(noteField()).toHaveValue("");
  });

  it("retains the blank draft and re-reads without announcing success when the old note comes back", async () => {
    preserveNoteOnWrite = true;
    await editNote("");
    await choose("Mettre en pause");

    expect(patches).toEqual([expect.objectContaining({ status: "paused", admin_note: null })]);
    expect(stored.admin_note).toBe(savedNote);
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Décision non confirmée" }));
    expect(fixture.fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "PATCH", "GET"]);
    await choose("En pause");
    expect(noteField()).toHaveValue("");
    expect(patches).toHaveLength(1);
  });

  it("shows a new stored note once its own draft has been confirmed and cleared", async () => {
    await editNote("");
    await choose("Mettre en pause");
    stored.admin_note = "Nouvelle note enregistrée par un autre administrateur.";
    await choose("En pause");
    expect(noteField()).toHaveValue(stored.admin_note);
  });
});
