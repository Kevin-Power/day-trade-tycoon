import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CoachMessage } from "@/components/coach-platform";
import { enterCoach } from "@/lib/coach-client";
import { coachTokenOf, COACH_OFFLINE } from "@/lib/coach-copy";
import { RefreshCw } from "@/lib/icons";

/**
 * The teacher link (2026-11-29, 石大哥 講師平台): trades the token for the teacher-link cookie (POST /api/coach/enter),
 * then replaces the address with /coach, so the token leaves the address bar and the history. `openExternalBrowser`
 * (LINE) and anything else in the query is dropped. Offline, it stays here and offers to try again.
 */
export const Route = createFileRoute("/coach_/$pass")({
  validateSearch: () => ({}),
  head: () => ({
    meta: [
      { title: "講師平台・當沖大富翁" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
      { name: "theme-color", content: "#0b0e13" },
    ],
  }),
  component: CoachEnterRoute,
});

function CoachEnterRoute() {
  const { pass } = Route.useParams();
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState(0);
  const [offline, setOffline] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    const leave = (link?: "closed" | "busy") => void navigate({ to: "/coach", search: link ? { link } : {}, replace: true });
    const token = coachTokenOf(`/coach/${pass}`);
    if (!token) {
      leave("closed");
      return;
    }
    void enterCoach(token).then((result) => {
      if (!active) return;
      if (result === "offline") setOffline(attempt);
      else leave(result === "ok" ? undefined : result);
    });
    return () => {
      active = false;
    };
  }, [pass, attempt, navigate]);
  if (offline === attempt)
    return (
      <CoachMessage title="連不上網站" text={COACH_OFFLINE}>
        <button type="button" className="academy-button-secondary min-h-12" onClick={() => setAttempt((value) => value + 1)}>
          <RefreshCw aria-hidden="true" />
          再試一次
        </button>
      </CoachMessage>
    );
  return <CoachMessage title="正在打開講師平台…" />;
}
