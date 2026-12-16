import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantMarketplace from "@/pages/MerchantMarketplace";
import MerchantPhotos from "@/pages/MerchantPhotos";
import MerchantHighlights from "@/pages/MerchantHighlights";
import MerchantMore from "@/pages/MerchantMore";
import { isBusinessOpenNow } from "@/lib/searchFilters";

const fake = vi.hoisted(() => ({ owner: { id: "pro-de-recette" }, fetch: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner, loading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const listing = {
  id: "commerce-de-recette", name: "Café de recette", city: "Montréal", address: "12 rue de recette",
  owner_user_id: fake.owner.id, avg_rating: 0, reviews_count: 0, is_active: true, is_open: true,
  photos: [], amenities: [], is_claimed: false, image_url: "https://photos.invalid/couverture-initiale.jpg",
  updated_at: "2026-12-12T08:00:00.123456+00:00",
};
const newCoverPath = "https://test.invalid/storage/v1/object/public/photos/business-covers/";
const logoUrl = "https://photos.invalid/logo-commerce.png";
let claimed: boolean;
let readBusinesses: (owner: string) => Response | Promise<Response>;
let readLogo: (id: string) => Response;
let coverReply: (image: string) => Response | Promise<Response>;
let specialtiesReply: (fields: Record<string, unknown>) => Response | Promise<Response>;
let specialHoursReply: (fields: Record<string, unknown>, url: URL) => Response;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.toast.mockClear();
  claimed = false;
  fake.owner = { id: listing.owner_user_id };
  readBusinesses = () => Response.json([{ ...listing, is_claimed: claimed }]);
  readLogo = () => Response.json({ id: listing.id, logo_url: logoUrl, profile_highlights: [] });
  coverReply = image => Response.json({ ...listing, image_url: image });
  specialtiesReply = () => { throw new Error("Écriture de description inattendue"); };
  specialHoursReply = () => { throw new Error("Écriture d’heures inattendue"); };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  notifyManager.setNotifyFunction(callback => { act(callback); });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (url.pathname.startsWith(`/storage/v1/object/photos/business-covers/${listing.id}/`)) {
      expect(options.method).toBe("POST");
      return Response.json({ Key: "photos/couverture.png" });
    }
    if (url.pathname === "/rest/v1/businesses" && options.method === "PATCH") {
      expect(url.searchParams.get("id")).toBe("eq." + listing.id);
      const fields = JSON.parse(String(options.body));
      if (Object.prototype.hasOwnProperty.call(fields, "special_hours")) return specialHoursReply(fields, url);
      if (Object.prototype.hasOwnProperty.call(fields, "description")) return specialtiesReply(fields);
      return coverReply(fields.image_url);
    }
    expect(options.method).toBe("GET");
    if (url.pathname === "/rest/v1/businesses") {
      expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
      if (url.searchParams.get("select") === "id,logo_url,profile_highlights") return readLogo(url.searchParams.get("id") ?? "");
      return readBusinesses(fake.owner.id);
    }
    return Response.json([]);
  });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  host.remove();
  vi.unstubAllGlobals();
});

function CurrentLocation() {
  const { pathname, search } = useLocation();
  return <output aria-label="Adresse de recette">{pathname + search}</output>;
}

async function show(waitForListing = true, start = "/merchant/marketplace") {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[start]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <CurrentLocation />
      <Routes>
        <Route path="/merchant/marketplace" element={<MerchantMarketplace />} />
        <Route path="/merchant/photos" element={<MerchantPhotos />} />
        <Route path="/merchant/highlights" element={<MerchantHighlights />} />
        <Route path="/merchant/more" element={<MerchantMore />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>));
  if (waitForListing) await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent(listing.name));
}
const clickButton = async (label: string) => {
  const button = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === label
    || button.getAttribute("aria-label") === label);
  expect(button).toBeEnabled();
  await act(async () => button?.click());
};

it.each([
  [false, "Revendication non confirmée"],
  [true, "Revendication confirmée"],
] as const)("présente uniquement le statut de revendication enregistré (%s)", async (value, label) => {
  claimed = value;
  await show();
  expect(host).toHaveTextContent(label);
  expect(host).not.toHaveTextContent("aujourd'hui");
  expect(host).not.toHaveTextContent("Marquer comme vérifiée");
});

it("ouvre uniquement le formulaire des renseignements depuis la modification du résumé", async () => {
  await show();
  await clickButton("Modifier le résumé");
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).toHaveTextContent("Informations de base");
  expect(dialog).toHaveTextContent("Cette modification ne confirme pas la revendication de la fiche.");
  expect(dialog).not.toHaveTextContent("QMAPS vérifiera vos modifications");
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it("enregistre une fermeture datée depuis la Vitrine sans modifier les heures hebdomadaires", async () => {
  const holiday = "2026-12-25";
  const regular = { friday: { closed: false, blocks: [{ open: "09:00", close: "17:00" }] } };
  const beforeVersion = "2026-12-11T03:01:00Z";
  let version = beforeVersion;
  let special: Record<string, unknown> | null = null;
  readBusinesses = () => Response.json([{ ...listing, hours_json: regular, special_hours: special, updated_at: version }]);
  specialHoursReply = (fields, url) => {
    expect(Object.fromEntries(url.searchParams)).toEqual({
      id: "eq." + listing.id,
      owner_user_id: "eq." + listing.owner_user_id,
      updated_at: "eq." + beforeVersion,
      select: "id,owner_user_id,updated_at,special_hours",
    });
    expect(fields).toEqual({ special_hours: { [holiday]: { closed: true, blocks: [], note: "" } } });
    special = fields.special_hours as Record<string, unknown>;
    version = "2026-12-11T03:01:01Z";
    return Response.json({ id: listing.id, owner_user_id: listing.owner_user_id, updated_at: version, special_hours: special });
  };
  const fridayMorning = new Date("2026-12-25T15:00:00Z");
  const followingFriday = new Date("2027-01-01T15:00:00Z");
  const currentBusiness = () => ({ ...listing, hours_json: regular, special_hours: special });
  expect(isBusinessOpenNow(currentBusiness(), fridayMorning)).toBe(true);

  await show();
  const weeklySection = [...host.querySelectorAll("h3")].find(h => h.textContent === "Heures d'ouverture")!;
  const weeklyEdit = [...weeklySection.parentElement.querySelectorAll("button")][0];
  await act(async () => weeklyEdit.click());
  let dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog).toHaveTextContent("Heures d'ouverture");
  expect(dialog.querySelector("input[type=date]")).toBeNull();
  await act(async () => [...dialog.querySelectorAll("button")].find(b => b.textContent?.trim() === "Annuler")!.click());
  await clickButton("Ajouter des heures spéciales");
  dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog).toHaveTextContent("Heures spéciales");
  const date = dialog.querySelector<HTMLInputElement>("input[type=date]")!;
  expect(date).toBeEnabled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(date, holiday);
    date.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const inDialog = (label: string) => [...dialog.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  await act(async () => inDialog("Ajouter").click());
  expect(dialog).toHaveTextContent(holiday);
  expect(dialog).toHaveTextContent("Fermé");
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  await act(async () => inDialog("Sauvegarder").click());
  expect(fake.fetch.mock.calls.filter(([, options]) => options.method === "PATCH")).toHaveLength(1);
  expect(fake.toast).toHaveBeenCalledWith({ title: "Heures spéciales sauvegardées" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(isBusinessOpenNow(currentBusiness(), fridayMorning)).toBe(false);
  expect(isBusinessOpenNow(currentBusiness(), followingFriday)).toBe(true);

  await clickButton("Ajouter des heures spéciales");
  expect(document.querySelector('[role="dialog"]')).toHaveTextContent(holiday);
});

const originalSpecialties = "Pain et pâtisseries sur place.";
const newSpecialties = "Pâtisseries sans gluten le samedi.";
async function openSpecialties() {
  const label = [...host.querySelectorAll("p")].find(item => item.textContent === "Spécialités")!;
  await act(async () => label.parentElement!.querySelector("button")!.click());
  const modal = document.querySelector('[role="dialog"]')!;
  const draft = modal.querySelector("textarea")!;
  expect.soft(modal).toHaveAccessibleDescription(/Ajoutez une brève description/);
  expect.soft(draft).toHaveAccessibleName(/Qu'est-ce qui rend votre entreprise unique/);
  expect(draft).toHaveValue(originalSpecialties);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(draft, newSpecialties);
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return { modal, draft, save: [...modal.querySelectorAll("button")].find(b => b.textContent?.trim() === "Sauvegarder")! };
}

it.each([
  ["vide", () => new Response(null, { status: 204 })],
  ["différent", () => Response.json({ id: listing.id, owner_user_id: fake.owner.id, description: originalSpecialties })],
  ["pour un autre propriétaire", () => Response.json({ id: listing.id, owner_user_id: "autre-compte", description: newSpecialties })],
] as const)("garde les spécialités saisies quand le reçu est %s", async (_kind, reply) => {
  readBusinesses = () => Response.json([{ ...listing, description: originalSpecialties }]);
  specialtiesReply = reply;
  await show();
  const { modal, draft, save } = await openSpecialties();
  await act(async () => save.click());
  expect(document.querySelector('[role="dialog"]')).toBe(modal);
  expect(draft).toHaveValue(newSpecialties);
  expect(modal.querySelector('[role="alert"]')).toHaveTextContent("Les spécialités n’ont pas été confirmées.");
  expect(fake.toast).not.toHaveBeenCalledWith({ title: "Spécialités mises à jour!" });
});

it("confirme les spécialités exactes après une seule écriture limitée à la fiche du marchand", async () => {
  let description = originalSpecialties;
  readBusinesses = () => Response.json([{ ...listing, description }]);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  specialtiesReply = async fields => {
    expect(fields).toEqual({ description: newSpecialties });
    await hold;
    description = newSpecialties;
    return Response.json({ id: listing.id, owner_user_id: fake.owner.id, description });
  };
  await show();
  const { draft, save } = await openSpecialties();
  await act(async () => { save.click(); save.click(); });
  const writes = fake.fetch.mock.calls.filter(([, options]) => options.method === "PATCH");
  expect(writes).toHaveLength(1);
  const [url] = writes[0];
  expect(Object.fromEntries(new URL(String(url)).searchParams)).toEqual({
    id: `eq.${listing.id}`, owner_user_id: `eq.${fake.owner.id}`, select: "id,owner_user_id,description",
  });
  expect(draft).toBeDisabled();
  expect(fake.toast).not.toHaveBeenCalledWith({ title: "Spécialités mises à jour!" });
  await act(async () => release());
  expect(fake.toast).toHaveBeenCalledWith({ title: "Spécialités mises à jour!" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host).toHaveTextContent(newSpecialties);
});

it("ouvre l’onglet marchand qui affiche réellement les avis", async () => {
  await show();
  await clickButton("Voir les avis");
  expect(host.querySelector("output")).toHaveTextContent(/^\/merchant\?tab=reviews$/);
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

async function clickStorefrontLogo() {
  const label = [...host.querySelectorAll("span")].find(element => element.textContent?.trim() === "Ajouter logo");
  const button = label?.closest("button");
  expect(button).toBeEnabled();
  await act(async () => button?.click());
}

it("ouvre le véritable éditeur de logo sur la fiche affichée dans la Vitrine", async () => {
  await show();
  readBusinesses = () => Response.json([{ ...listing, id: "autre-commerce" }, listing]);
  readLogo = id => {
    expect(id).toBe(`eq.${listing.id}`);
    return Response.json({ id: listing.id, logo_url: logoUrl, profile_highlights: [] });
  };
  await clickStorefrontLogo();
  expect(host.querySelector("output")).toHaveTextContent(/^\/merchant\/highlights$/);
  await vi.waitFor(() => expect(host.querySelector('input[type="url"]')).toHaveValue(logoUrl));
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it("n’ouvre aucun formulaire de logo pour une autre fiche si la fiche ciblée n’est plus au catalogue", async () => {
  await show();
  readBusinesses = () => Response.json([{ ...listing, id: "autre-commerce" }]);
  await clickStorefrontLogo();
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Cette fiche n’est plus disponible."));
  expect(host.querySelector('input[type="url"]')).toBeNull();
  expect(fake.fetch.mock.calls.some(([input]) => new URL(String(input)).searchParams.get("select") === "id,logo_url,profile_highlights")).toBe(false);
});

function storefrontHighlights() {
  const heading = [...host.querySelectorAll("h3")].find(item => item.textContent === "Points forts de l'entreprise")!;
  return heading.closest("section") ?? heading.parentElement!.parentElement!;
}

it("affiche les points forts enregistrés et ouvre leur éditeur pour la même fiche", async () => {
  const stored = ["eco", "gift", "ancienne-valeur", "toString"];
  readBusinesses = () => Response.json([{ ...listing, profile_highlights: stored }]);
  await show();
  expect(storefrontHighlights()).toHaveTextContent("Pratiques écoresponsables");
  expect(storefrontHighlights()).toHaveTextContent("Cartes cadeaux");
  expect(storefrontHighlights()).not.toHaveTextContent(/Happy hour|Familial|Terrasse|Upgrade|ancienne-valeur|toString/);

  readBusinesses = () => Response.json([{ ...listing, id: "autre-commerce" }, listing]);
  readLogo = id => {
    expect(id).toBe(`eq.${listing.id}`);
    return Response.json({ id: listing.id, logo_url: logoUrl, profile_highlights: ["eco", "gift"] });
  };
  await clickButton("Modifier les points forts");
  expect(host.querySelector("output")).toHaveTextContent(/^\/merchant\/highlights$/);
  await vi.waitFor(() => {
    const label = [...host.querySelectorAll("fieldset label")].find(el => el.textContent?.trim() === "Cartes cadeaux");
    expect(label?.querySelector("input")).toBeChecked();
  });
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it("n’annonce aucun point fort si la fiche n’en a pas d’enregistré", async () => {
  await show();
  expect(storefrontHighlights()).toHaveTextContent("Aucun point fort enregistré.");
  expect(storefrontHighlights()).not.toHaveTextContent(/Happy hour|Familial|Terrasse|Upgrade/);
});

it("garde le raccourci du logo lié au compte qui a ouvert la fiche", async () => {
  await show();
  await clickStorefrontLogo();
  await vi.waitFor(() => expect(host.querySelector('input[type="url"]')).toHaveValue(logoUrl));
  const reads = fake.fetch.mock.calls.length;
  fake.owner = { id: "autre-pro" };
  await show(false);
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Cette fiche n’est plus disponible.");
  expect(host.querySelector('input[type="url"]')).toBeNull();
  expect(fake.fetch.mock.calls).toHaveLength(reads);
});

it("ouvre aussi le véritable éditeur de logo depuis le menu Plus", async () => {
  await show(false, "/merchant/more");
  await clickButton("Logo");
  expect(host.querySelector("output")).toHaveTextContent(/^\/merchant\/highlights$/);
  await vi.waitFor(() => expect(host.querySelector('input[type="url"]')).toHaveValue(logoUrl));
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it("affiche le logo HTTPS enregistré et revient à l’initiale si l’image ne charge pas", async () => {
  readBusinesses = () => Response.json([{ ...listing, logo_url: logoUrl }]);
  await show();
  const logo = host.querySelector(`img[src="${logoUrl}"]`);
  expect(logo).not.toBeNull();
  await act(async () => logo!.dispatchEvent(new Event("error")));
  expect(host.querySelector(`img[src="${logoUrl}"]`)).toBeNull();
  expect(host.querySelector('[aria-label="Logo du commerce"]')).toHaveTextContent(/^C$/);
  expect(coverImage()).toHaveAttribute("src", listing.image_url);
});

it("affiche l’initiale sans charger un logo HTTP", async () => {
  readBusinesses = () => Response.json([{ ...listing, logo_url: "http://photos.invalid/logo.png" }]);
  await show();
  const preview = host.querySelector('[aria-label="Logo du commerce"]');
  expect(preview).toHaveTextContent(/^C$/);
  expect(preview?.querySelector("img")).toBeNull();
});

it.each(["Ajouter photo", "plus de la galerie", "Voir tout →"])("ouvre la galerie confirmée du même commerce depuis %s sans écrire", async control => {
  await show();
  const visibleImage = "https://photos.invalid/galerie-commerce-courant.png";
  const otherImage = "https://photos.invalid/galerie-autre.png";
  // The next read may return another owned row first. Keep this exact storefront.
  readBusinesses = () => Response.json([
    { ...listing, id: "autre-commerce", photos: [otherImage] },
    { ...listing, photos: [visibleImage] },
  ]);
  if (control === "plus de la galerie") {
    const heading = [...host.querySelectorAll("h3")].find(element => element.textContent === "Photos et vidéos");
    const buttons = heading?.parentElement?.parentElement?.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    await act(async () => buttons![1].click());
  } else {
    await clickButton(control);
  }
  expect(host.querySelector("output")).toHaveTextContent(/^\/merchant\/photos$/);
  expect(host).toHaveTextContent("Téléverser une photo");
  expect(host.querySelector("img")).toHaveAttribute("src", visibleImage);
  expect(host.querySelector(`img[src="${otherImage}"]`)).toBeNull();
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it("n’ouvre pas une autre galerie si la fiche choisie n’est plus dans le catalogue marchand", async () => {
  await show();
  readBusinesses = () => Response.json([{ ...listing, id: "autre-commerce", photos: [] }]);
  await clickButton("Voir tout →");
  expect(host).toHaveTextContent("Cette fiche n’est plus disponible dans votre galerie.");
  expect(host).not.toHaveTextContent("Téléverser une photo");
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it("ne réaffecte pas un lien de galerie de la Vitrine après un changement de compte", async () => {
  await show();
  await clickButton("Voir tout →");
  expect(host).toHaveTextContent("Téléverser une photo");
  const reads = fake.fetch.mock.calls.length;
  fake.owner = { id: "autre-pro" };
  await show(false);
  expect(host).toHaveTextContent("Cette fiche n’est plus disponible dans votre galerie.");
  expect(host).not.toHaveTextContent("Téléverser une photo");
  expect(fake.fetch.mock.calls).toHaveLength(reads);
});

it("ouvre la visibilité et l’état d’activité sans proposer de vérification", async () => {
  await show();
  expect(host).toHaveTextContent("Ouvert / En opération");
  await clickButton("Modifier l’état d’activité");
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).toHaveTextContent("Statut de l'entreprise");
  expect(dialog).toHaveTextContent("Masqué de la liste publique");
  expect(dialog).not.toHaveTextContent("Marquer comme vérifiée");
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it.each([503, 200])("ne propose pas de créer un commerce si la lecture n’est pas confirmée (%s)", async status => {
  readBusinesses = () => Response.json(status === 503 ? { message: "Indisponible" } : null, { status });
  await show(false);
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger vos commerces."));
  expect(host).not.toHaveTextContent("Aucune entreprise trouvée.");
  expect(host).not.toHaveTextContent("Créer mon entreprise");

  let finish!: (response: Response) => void;
  readBusinesses = () => new Promise<Response>(resolve => { finish = resolve; });
  await clickButton("Réessayer");
  expect(host).not.toHaveTextContent("Créer mon entreprise");
  expect(host).not.toHaveTextContent("Aucune entreprise trouvée.");
  await act(async () => finish(Response.json([listing])));
  await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent(listing.name));
  const reads = fake.fetch.mock.calls.filter(([input]) => new URL(String(input)).pathname === "/rest/v1/businesses");
  expect(reads).toHaveLength(2);
  expect(reads.every(([input, options]) => options.method === "GET"
    && new URL(String(input)).searchParams.get("owner_user_id") === "eq." + fake.owner.id)).toBe(true);
});

it("conserve la création si la liste vide a réellement été confirmée", async () => {
  readBusinesses = () => Response.json([]);
  await show(false);
  await vi.waitFor(() => expect(host).toHaveTextContent("Aucune entreprise trouvée."));
  expect(host).toHaveTextContent("Créer mon entreprise");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("annule la lecture de l’ancien compte sans remplacer la fiche du nouveau", async () => {
  const originalOwner = fake.owner.id;
  const next = { ...listing, id: "autre-commerce", name: "Autre commerce de recette", owner_user_id: "autre-pro" };
  let finish!: (response: Response) => void;
  readBusinesses = owner => owner === originalOwner
    ? new Promise<Response>(resolve => { finish = resolve; })
    : Response.json([next]);
  await show(false);
  await vi.waitFor(() => expect(fake.fetch).toHaveBeenCalledTimes(1));
  const initialRead = fake.fetch.mock.calls[0][1];
  fake.owner = { id: next.owner_user_id };
  await show(false);
  await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent(next.name));
  await act(async () => finish(Response.json([listing])));
  expect(host.querySelector("h1")).toHaveTextContent(next.name);
  expect(initialRead.signal?.aborted).toBe(true);
  expect(host).not.toHaveTextContent(listing.name);
});

const coverImage = () => host.querySelector(`img[alt="${listing.name}"]`);
const successTitle = "Photo de couverture mise à jour!";

async function submitCover() {
  const field = host.querySelector<HTMLInputElement>('input[type="file"]:last-of-type')!;
  const file = new File(["recette"], "couverture.png", { type: "image/png" });
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
  await act(async () => field.dispatchEvent(new Event("change", { bubbles: true })));
}

it.each(["no receipt", "different image", "different listing"] as const)("garde l’ancienne couverture sans confirmation exacte (%s)", async reply => {
  coverReply = image => reply === "no receipt" ? new Response(null, { status: 204 })
    : Response.json(reply === "different image" ? listing : { ...listing, id: "autre-fiche", image_url: image });
  await show();
  await submitCover();

  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: successTitle }));
  expect(coverImage()).toHaveAttribute("src", listing.image_url);
  expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
});

it("affiche la couverture reçue après un seul PATCH limité à la fiche et au propriétaire", async () => {
  await show();
  await submitCover();

  expect(coverImage()?.getAttribute("src")).toContain(newCoverPath + listing.id);
  expect(fake.toast).toHaveBeenCalledExactlyOnceWith({ title: successTitle });
  const writes = fake.fetch.mock.calls.filter(([, options]) => options.method === "PATCH");
  expect(writes).toHaveLength(1);
  const params = new URL(String(writes[0][0])).searchParams;
  expect(params.get("owner_user_id")).toBe("eq." + listing.owner_user_id);
  expect(params.get("select")).toBe("id,owner_user_id,image_url");
});

it("ignore le reçu tardif de la couverture après un changement de compte", async () => {
  let finish!: (response: Response) => void;
  let submittedImage = "";
  coverReply = image => {
    submittedImage = image;
    return new Promise<Response>(resolve => { finish = resolve; });
  };
  const next = { ...listing, id: "autre-commerce", name: "Autre commerce de recette", owner_user_id: "autre-pro",
    image_url: "https://photos.invalid/autre-commerce.png" };
  readBusinesses = owner => Response.json([owner === listing.owner_user_id ? listing : next]);
  await show();
  await submitCover();
  expect(submittedImage).toContain(newCoverPath);
  fake.owner = { id: next.owner_user_id };
  await show(false);
  await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent(next.name));
  await act(async () => finish(Response.json({ ...listing, image_url: submittedImage })));

  expect(host.querySelector(`img[alt="${next.name}"]`)).toHaveAttribute("src", next.image_url);
  expect(fake.toast).not.toHaveBeenCalled();
});
