"use client";

import { useSyncExternalStore } from "react";

type SchemeMode = "system" | "light" | "dark";

interface ThemeSnapshot {
  mode: SchemeMode;
  systemDark: boolean;
}

const SERVER_SNAPSHOT: ThemeSnapshot = { mode: "system", systemDark: false };

function readSnapshot(): ThemeSnapshot {
  if (typeof window === "undefined") return SERVER_SNAPSHOT;
  let mode: SchemeMode = "system";
  try {
    const val = window.localStorage.getItem("color-scheme");
    if (val === "light" || val === "dark") mode = val;
  } catch {
    // ignore storage errors
  }
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  return { mode, systemDark };
}

let cachedSnapshot: ThemeSnapshot = SERVER_SNAPSHOT;

function getSnapshot(): ThemeSnapshot {
  const next = readSnapshot();
  if (cachedSnapshot.mode === next.mode && cachedSnapshot.systemDark === next.systemDark) {
    return cachedSnapshot;
  }
  cachedSnapshot = next;
  return cachedSnapshot;
}

function getServerSnapshot(): ThemeSnapshot {
  return SERVER_SNAPSHOT;
}

function applyScheme(mode: SchemeMode) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute("content", mode === "system" ? "light dark" : mode);
  }
}

const listeners = new Set<() => void>();

function subscribe(callback: () => void) {
  listeners.add(callback);
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onMqChange = () => callback();
  const onStorage = (e: StorageEvent) => {
    if (e.key === "color-scheme") {
      const next = e.newValue === "light" || e.newValue === "dark" ? e.newValue : "system";
      applyScheme(next);
      callback();
    }
  };
  mq.addEventListener("change", onMqChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(callback);
    mq.removeEventListener("change", onMqChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function ThemeToggle() {
  const { mode, systemDark } = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const renderedDark = mode === "dark" || (mode === "system" && systemDark);

  function handleToggle() {
    const target: "light" | "dark" = renderedDark ? "light" : "dark";
    const sys = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    let nextMode: SchemeMode;
    try {
      if (target === sys) {
        window.localStorage.removeItem("color-scheme");
        nextMode = "system";
      } else {
        window.localStorage.setItem("color-scheme", target);
        nextMode = target;
      }
    } catch {
      nextMode = target;
    }
    applyScheme(nextMode);
    for (const notify of listeners) {
      notify();
    }
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={renderedDark ? "Switch to light theme" : "Switch to dark theme"}
      className="ic-btn-sm ic-btn-secondary text-sm"
      data-testid="theme-toggle"
    >
      <span aria-hidden="true">{renderedDark ? "☀️" : "🌙"}</span>
      <span>{renderedDark ? "Light" : "Dark"}</span>
      {mode === "system" && <span className="ic-muted text-xs">(Auto)</span>}
    </button>
  );
}
