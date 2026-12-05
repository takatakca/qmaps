import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { afterEach, expect, it, vi } from "vitest";
import { Toast, ToastAction, ToastProvider, ToastTitle, ToastViewport } from "@/components/ui/toast";

let styles: HTMLStyleElement | undefined;

afterEach(() => {
  cleanup();
  styles?.remove();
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
  const { rerender } = render(notification(true));
  const toast = screen.getByTestId("toast");
  const viewport = screen.getByTestId("toast-viewport");
  expect(toast).toHaveAttribute("data-state", "open");
  expect(getComputedStyle(toast).pointerEvents).toBe("auto");
  fireEvent.click(screen.getByRole("button", { name: "Voir la fiche" }));
  expect(onAction).toHaveBeenCalledOnce();

  rerender(notification(false));
  expect(toast).toBeInTheDocument();
  expect(toast).toHaveAttribute("data-state", "closed");
  expect(getComputedStyle(toast).pointerEvents).toBe("none");
  expect(getComputedStyle(viewport).pointerEvents).toBe("none");
});
