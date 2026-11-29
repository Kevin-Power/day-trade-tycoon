import { createFileRoute } from "@tanstack/react-router";
import { CoachPage } from "@/components/coach-platform";

type CoachSearch = { link?: "closed" | "busy" };

/**
 * 石大哥's 講師平台 (2026-11-29). Opened by the teacher link (/coach/<token> trades the token for a cookie and comes
 * here), or by a teacher or the site owner signed in. `?link=` is what opening a link just answered.
 */
export const Route = createFileRoute("/coach")({
  validateSearch: (search: Record<string, unknown>): CoachSearch =>
    search.link === "closed" || search.link === "busy" ? { link: search.link } : {},
  head: () => ({
    meta: [
      { title: "講師平台・當沖大富翁" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "theme-color", content: "#0b0e13" },
    ],
  }),
  component: CoachRoute,
});

function CoachRoute() {
  const { link } = Route.useSearch();
  return <CoachPage refused={link} />;
}
