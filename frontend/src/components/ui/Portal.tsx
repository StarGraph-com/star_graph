"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Renders children into document.body.
 *
 * Editor side panels are flex items with their own z-index, so each one is a
 * stacking context. A menu or modal rendered inside a panel can't rise above
 * the neighbouring panels or the top bar, whatever its own z-index. Wrap such
 * overlays in <Portal> so they stack against the whole page.
 *
 * Only use it for content that appears after user interaction (menus, dialogs):
 * on the server it renders nothing.
 */
export function Portal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(children, document.body);
}
