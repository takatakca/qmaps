import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toast, ToastAction, ToastProvider, ToastTitle, ToastViewport } from "@/components/ui/toast";

let root: Root;
let host: HTMLDivElement;
let styles: HTMLStyleElement | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  styles?.remove();
  vi.unstubAllGlobals();
});

it("keeps open toast actions interactive without letting a retained closed toast or viewport block navigation", async () => {
  // Resolve the actual component's Tailwind rules, rather than only asserting a class name.
  const { css } = await postcss([tailwindcss({
    content: [{ raw: readFileSync("src/components/ui/toast.tsx", "utf8"), extension: "tsx" }],
    corePlugins: ["pointerEvents"],
  })]).process("@tailwind utilities;", { from: undefined });
  styles = document.createElement("style");
  styles.textContent = css;
  document.head.append(styles);

  const onAction = vi.fn();
  const notification = (open: boolean) => (
    <ToastProvider duration={Infinity}>
      {/* Retain the closed element just as Presence does during an exit animation. */}
      <Toast forceMount open={open} data-testid="toast">
        <ToastTitle>Sauvegardé!</ToastTitle>
        <ToastAction altText="Voir la fiche sauvegardée" onClick={onAction}>Voir la fiche</ToastAction>
      </Toast>
      <ToastViewport data-testid="toast-viewport" />
    </ToastProvider>
  );
  await act(async () => root.render(notification(true)));
  const toast = host.querySelector<HTMLElement>('[data-testid="toast"]')!;
  const viewport = host.querySelector<HTMLElement>('[data-testid="toast-viewport"]')!;
  expect(toast).toHaveAttribute("data-state", "open");
  expect(getComputedStyle(toast).pointerEvents).toBe("auto");
  const action = toast.querySelector<HTMLButtonElement>("button")!;
  expect(action).toHaveTextContent("Voir la fiche");
  await act(async () => action.click());
  expect(onAction).toHaveBeenCalledOnce();

  await act(async () => root.render(notification(false)));
  expect(toast).toBeInTheDocument();
  expect(toast).toHaveAttribute("data-state", "closed");
  expect(getComputedStyle(toast).pointerEvents).toBe("none");
  expect(getComputedStyle(viewport).pointerEvents).toBe("none");
});
