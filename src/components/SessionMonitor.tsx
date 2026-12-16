"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function SessionMonitor() {
  const router = useRouter();

  useEffect(() => {
    let active = true;

    async function checkSession() {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        if (!active) return;
        if (res.status === 401) {
          router.replace("/login?reason=inactive");
        }
      } catch {
        // Ignore transient network errors
      }
    }

    const interval = window.setInterval(checkSession, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkSession();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router]);

  return null;
}
