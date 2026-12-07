import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { joinTarget } from "@/lib/truewave-intake";

/**
 * The teacher's class link (2026-11-14). The gate in front of every page shows the class-pass entry screen while
 * the classroom is closed (see lib/gate/context.tsx); once the pass has opened it, this sends the learner to the
 * lobby and drops the link from the address bar. A 真波股研 link's `from` and `watch` go along to the lobby, where
 * TruewaveIntake takes them (2026-12-06, joinTarget); `openExternalBrowser` (LINE) and anything else is dropped.
 */
export const Route = createFileRoute("/join/$pass")({
  validateSearch: () => ({}),
  component: JoinRoute,
});

function JoinRoute() {
  const router = useRouter();
  useEffect(() => {
    // Straight to the router's history, so `watch` arrives exactly as given: the router's own search handling would
    // read a lone `watch=2330` as a number and write the list back with %2C.
    router.history.replace(joinTarget(router.history.location.search));
  }, [router]);
  return <div className="min-h-dvh bg-bg p-8 text-muted">正在進入教室…</div>;
}
