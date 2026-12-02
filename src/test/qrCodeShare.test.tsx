import { act, type ComponentProps } from "react";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QRCode from "@/pages/QRCode";
import Profile from "@/pages/Profile";

const fixture = vi.hoisted(() => ({
  qr: vi.fn(), copy: vi.fn(), user: { id: "qa-private-id", email: "qa-private-handle@example.invalid" },
}));
vi.mock("qrcode.react", async importOriginal => {
  const actual = await importOriginal<typeof import("qrcode.react")>();
  return {
    ...actual,
    QRCodeSVG: (props: ComponentProps<typeof actual.QRCodeSVG>) => {
      fixture.qr(props.value);
      return <actual.QRCodeSVG {...props} />;
    },
  };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.user, loading: false, signOut: vi.fn() }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({ select: () => ({ eq: (_column: string, accountId: string) => ({
      abortSignal: () => table === "profiles"
        ? { maybeSingle: async () => ({ data: { id: accountId, display_name: "Profil de recette" }, error: null }) }
        : Promise.resolve({ count: 0, error: null }),
    }) }) }),
  },
}));

const publicUrl = "https://qmaps.ca/";
const qrTitle = "Code QR vers l’accueil de QMAPS";
const privateQuery = "?account=qa-private-id&handle=qa-private-handle";
let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;
let previousPath: string;
let clipboard: PropertyDescriptor | undefined;

const setClipboard = (value: { writeText: typeof fixture.copy } | undefined) =>
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.qr.mockClear();
  fixture.copy.mockReset().mockResolvedValue(undefined);
  clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  setClipboard({ writeText: fixture.copy });
  previousPath = location.pathname + location.search + location.hash;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
  notifyManager.setNotifyFunction(callback => callback());
  host.remove();
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
  history.replaceState(null, "", previousPath);
  vi.unstubAllGlobals();
});

async function mount(path = "/qr-code" + privateQuery) {
  history.replaceState(null, "", path);
  await act(async () => root.render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/qr-code" element={<QRCode />} />
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

const label = (node: Element) => node.getAttribute("aria-label") ?? node.textContent?.trim();
const link = (name: string) => [...host.querySelectorAll("a")].find(node => label(node) === name);
const button = (name: string) => [...host.querySelectorAll("button")].find(node => label(node) === name);

describe("public QMAPS sharing", () => {
  it("renders a real QR and copies only the public URL, never the profile or the current query", async () => {
    await mount();
    expect(host.querySelector("h1")).toHaveTextContent(/^Partager QMAPS$/);
    expect(host).toHaveTextContent("Votre profil reste privé.");
    const qr = [...host.querySelectorAll("svg")].find(node => node.querySelector("title")?.textContent === qrTitle);
    expect(qr?.querySelector("path")).toBeInTheDocument();
    expect(fixture.qr).toHaveBeenCalledWith(publicUrl);
    expect(fixture.qr.mock.calls.every(([value]) => value === publicUrl)).toBe(true);
    expect(link("Ouvrir QMAPS")).toHaveAttribute("href", publicUrl);
    expect(link("Retour au profil")).toHaveAttribute("href", "/profile");
    expect(button("Scanner")).toBeUndefined();
    expect(host).not.toHaveTextContent("qa-private-handle");
    expect(button("Copier le lien")).toBeEnabled();
    await act(async () => button("Copier le lien")!.click());
    expect(fixture.copy).toHaveBeenCalledExactlyOnceWith(publicUrl);
    expect(host).toHaveTextContent("Lien copié.");
  });

  it.each(["missing", "denied"])("keeps the public link on a %s clipboard without claiming success", async failure => {
    if (failure === "missing") setClipboard(undefined);
    else fixture.copy.mockRejectedValueOnce(new DOMException("Clipboard unavailable", "NotAllowedError"));
    await mount();
    await act(async () => button("Copier le lien")!.click());
    expect(host).toHaveTextContent("Copie indisponible. Ouvrez QMAPS pour partager l’adresse.");
    expect(host).not.toHaveTextContent("Lien copié.");
    expect(link("Ouvrir QMAPS")).toHaveAttribute("href", publicUrl);
  });

  it("connects the Classic profile to the same public QR without forwarding profile query values", async () => {
    await mount("/profile" + privateQuery);
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Profil de recette"));
    const share = link("Partager QMAPS");
    expect(share).toHaveAttribute("href", "/qr-code");
    await act(async () => share!.click());
    expect(host.querySelector("h1")).toHaveTextContent("Partager QMAPS");
    expect(link("Ouvrir QMAPS")).toHaveAttribute("href", publicUrl);
  });
});
