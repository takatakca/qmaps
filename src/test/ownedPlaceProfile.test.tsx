import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceProfile from "@/components/account/OwnedPlaceProfile";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
const place = "a1000000-0000-4000-8000-000000000001";
const viewer = "b1000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/profile?account=${viewer}`;

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function mount(onSave?: Parameters<typeof OwnedPlaceProfile>[0]["onSave"]) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceProfile place={place} viewer={viewer} onSave={onSave} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("form")).not.toBeNull());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
  api.mockReset();
});

function type(selector: string, prototype: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const input = host.querySelector(selector)!;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("édition dans Mon commerce", () => {
  it("saves only the display name and description for the current viewer and stable listing", async () => {
    const saved = { id: place, name: "Marché quartier", description: "Marché de quartier." };
    api.mockResolvedValueOnce({ id: place, name: "Marché", description: null }).mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => {
      type("#owned-profile-name", HTMLInputElement.prototype, " Marché quartier ");
      type("#owned-profile-description", HTMLTextAreaElement.prototype, "Marché de quartier.");
    });
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche enregistrée."));
    expect(api).toHaveBeenNthCalledWith(1, endpoint);
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", { name: saved.name, description: saved.description });
    expect(onSave).toHaveBeenCalledWith(saved);
  });

  it("does not treat a session change as a successful edit", async () => {
    api.mockResolvedValueOnce({ id: place, name: "Marché", description: null })
      .mockRejectedValueOnce(new QmapsRequestError(409, "Session modifiée"));
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(onSave).not.toHaveBeenCalled();
  });
});
