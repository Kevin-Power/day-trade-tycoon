import { createFileRoute } from "@tanstack/react-router";
import { TruewavePageView } from "@/components/truewave-page";

export const Route = createFileRoute("/truewave")({
  component: TruewavePageView,
  head: () => ({
    meta: [
      { title: "真波股研觀察清單 · 當沖大富翁" },
      { name: "description", content: "你的真波股研觀察清單，以及真波金鑰的設定。" },
    ],
  }),
});
