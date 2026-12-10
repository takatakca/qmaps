import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceSpecialHours from "@/components/account/OwnedPlaceSpecialHours";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/hooks/useDirectoryAccount", () => ({ currentDirectoryAccount: vi.fn() }));
vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
const account = vi.mocked(currentDirectoryAccount);
const place = "a5000000-0000-4000-8000-000000000001";
const viewer = "b5000000-0000-4000-8000-000000000002";
const endpoint = \`places/\${place}/special-hours?account=\${viewer}\`;
const loaded = (special_hours: unknown) => ({ id: place, special_hours });

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><OwnedPlaceSpecialHours place={place} viewer={viewer} /></QueryClientProvider>);
}

describe("heures spéciales dans Mon commerce", () => {
  beforeEach(() => {
    api.mockReset();
    account.mockReset();
    account.mockResolvedValue(viewer);
  });

  it("ajoute une exception ouverte et envoie la version attendue", async () => {
    api.mockResolvedValueOnce(loaded(null)).mockImplementationOnce(async (_path, method, body) => {
      if (method === "PUT") return loaded((body as { special_hours: unknown }).special_hours);
      return loaded(null);
    });
    setup();
    await screen.findByRole("region", { name: "Modifier mes heures spéciales" });
    fireEvent.change(screen.getByLabelText("Nouvelle date spéciale"), { target: { value: "2026-12-25" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter une date" }));
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByLabelText("Ouverture 2026-12-25, plage 1"), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText("Fermeture 2026-12-25, plage 1"), { target: { value: "03:00" } });
    expect(screen.getByText("À (lendemain)")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Ex. : jour férié"), { target: { value: "Noël" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer les heures spéciales" }));
    await screen.findByText("Heures spéciales enregistrées.");
    const put = api.mock.calls.find(([, method]) => method === "PUT");
    expect(put?.[0]).toBe(endpoint);
    expect((put?.[2] as { expected: unknown }).expected).toBeNull();
    expect((put?.[2] as { special_hours: Record<string, { blocks: { open: string; close: string }[]; note: string }> }).special_hours["2026-12-25"])
      .toMatchObject({ blocks: [{ open: "18:00", close: "03:00" }], note: "Noël" });
  });

  it("conserve le brouillon lorsqu'un conflit de version survient", async () => {
    api.mockResolvedValueOnce(loaded(null))
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"));
    setup();
    await screen.findByRole("region", { name: "Modifier mes heures spéciales" });
    fireEvent.change(screen.getByLabelText("Nouvelle date spéciale"), { target: { value: "2026-12-25" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter une date" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer les heures spéciales" }));
    await screen.findByText(/ont changé/);
    expect(screen.getByText("2026-12-25")).toBeInTheDocument();
  });

  it("ne permet pas d'enregistrer une plage égale", async () => {
    api.mockResolvedValueOnce(loaded({ "2026-12-25": { closed: false, blocks: [{ open: "09:00", close: "17:00" }] } }));
    setup();
    await screen.findByRole("region", { name: "Modifier mes heures spéciales" });
    fireEvent.change(screen.getByLabelText("Fermeture 2026-12-25, plage 1"), { target: { value: "09:00" } });
    expect(screen.getByRole("button", { name: "Enregistrer les heures spéciales" })).toBeDisabled();
  });
});
