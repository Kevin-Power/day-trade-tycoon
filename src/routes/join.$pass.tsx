import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * The teacher's class link (2026-11-14). The gate in front of every page shows the class-pass entry screen while
 * the classroom is closed (see lib/gate/context.tsx); once the pass has opened it, this sends the learner to the
 * lobby and drops the link from the address bar. `openExternalBrowser` (LINE) and anything else in the query is
 * dropped.
 */
export const Route = createFileRoute("/join/$pass")({
  validateSearch: () => ({}),
  component: JoinRoute,
});

function JoinRoute() {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({ to: "/", replace: true });
  }, [navigate]);
  return <div className="min-h-dvh bg-bg p-8 text-muted">正在進入教室…</div>;
}
