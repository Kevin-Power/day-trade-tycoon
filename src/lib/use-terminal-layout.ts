import { useSyncExternalStore } from "react";

export type TerminalLayout = "phone" | "tablet" | "desktop" | "senior";
export type ViewportLayout = Exclude<TerminalLayout, "senior">;

export const TABLET_QUERY = "(min-width: 768px)";
export const DESKTOP_QUERY = "(min-width: 1200px)";
/**
 * A phone held sideways (2026-11-29, class 12/1): 844×390 or 932×430 is wide enough for the tablet grid, which has no
 * bottom tabs or trade bar and pushed the 江波圖 below the first screen. A short landscape touch screen is a phone.
 * Tablets are taller than 500px either way (an iPad mini held sideways is 744px).
 */
export const PHONE_LANDSCAPE_QUERY = "(orientation: landscape) and (max-height: 500px) and (pointer: coarse)";
const QUERIES = [PHONE_LANDSCAPE_QUERY, TABLET_QUERY, DESKTOP_QUERY];

/** The layout for a viewport, from whether each media query matches. Pure, for tests. */
export function viewportLayout(matches: (query: string) => boolean): ViewportLayout {
  if (matches(PHONE_LANDSCAPE_QUERY)) return "phone";
  if (matches(DESKTOP_QUERY)) return "desktop";
  return matches(TABLET_QUERY) ? "tablet" : "phone";
}

function subscribe(listener: () => void) {
  const queries = QUERIES.map((query) => window.matchMedia(query));
  for (const query of queries) query.addEventListener("change", listener);
  return () => {
    for (const query of queries) query.removeEventListener("change", listener);
  };
}

function getSnapshot(): ViewportLayout {
  return viewportLayout((query) => window.matchMedia(query).matches);
}

function getServerSnapshot(): ViewportLayout {
  return "phone";
}

/** Render one layout at a time; CSS-hidden trading panels must not stay active. */
export function useTerminalLayout(senior = false): TerminalLayout {
  const viewport = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return senior ? "senior" : viewport;
}
