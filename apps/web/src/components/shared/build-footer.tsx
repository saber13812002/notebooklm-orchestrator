import { useEffect, useState } from "react";
import { BUILD_INFO, fetchBuildInfo } from "@/lib/build-info";

/**
 * Subtle build/release indicator pinned to the bottom-start corner of the
 * panel: version + build time (+ short commit when known). Lets an operator
 * confirm at a glance that a fresh deploy is live on production
 * (https://ai.ismc.ir/nlo/) instead of a cached bundle.
 *
 * Values come from the build-time inlined bundle (build-info.ts); on mount
 * we additionally cross-check /api/health so the server's own reported
 * version/time win when they differ (e.g. dist rebuilt without server restart).
 */
export function BuildFooter() {
  const [info, setInfo] = useState(BUILD_INFO);

  useEffect(() => {
    let live = true;
    void fetchBuildInfo().then((server) => {
      if (live && server) setInfo(server);
    });
    return () => {
      live = false;
    };
  }, []);

  const label = `v${info.version}${info.commit ? ` (${info.commit})` : ""} · ${info.builtAt}`;

  return (
    <footer
      role="region"
      className="pointer-events-none fixed bottom-1.5 start-2 z-50 select-none text-[10px] leading-none text-muted-foreground/60"
      title={`نسخه ${info.version} — زمان بیلد: ${info.builtAt}`}
      aria-label={`Build v${info.version} at ${info.builtAt}`}
      dir="ltr"
    >
      {label}
    </footer>
  );
}
