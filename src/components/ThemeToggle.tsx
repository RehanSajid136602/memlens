"use client";

import React, { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { AnimatePresence, motion } from "framer-motion";
import { Sun, Moon, Monitor } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export type ThemeChoice = "light" | "dark" | "system";

export function cycleThemeMode(current: string | undefined): ThemeChoice {
  if (current === "light") return "dark";
  if (current === "dark") return "system";
  return "light";
}

export default function ThemeToggle() {
  const [mounted, setMounted] = useState(false);
  const { theme, setTheme, resolvedTheme } = useTheme();

  useEffect(() => {
    setMounted(true);
  }, []);

  // Keyboard shortcut: Ctrl/Cmd + Shift + L cycles Light -> Dark -> System
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "L" || e.key === "l")) {
        e.preventDefault();
        setTheme(cycleThemeMode(theme));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [theme, setTheme]);

  // Keep <meta name="theme-color"> synced with resolved theme
  useEffect(() => {
    if (!mounted) return;
    const color = resolvedTheme === "dark" ? "#0B0E14" : "#FAF7F2";
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    meta.content = color;
  }, [mounted, resolvedTheme]);

  if (!mounted) {
    return (
      <div
        className="h-8 w-[108px] rounded-xl border border-border bg-surface-sunken"
        aria-hidden="true"
      />
    );
  }

  const currentMode: ThemeChoice =
    theme === "light" || theme === "dark" || theme === "system" ? theme : "system";

  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <div>
            <ToggleGroup
              type="single"
              value={currentMode}
              onValueChange={(val) => {
                if (val === "light" || val === "dark" || val === "system") {
                  setTheme(val);
                }
              }}
              aria-label={`Theme mode: ${currentMode} (Ctrl+Shift+L to cycle)`}
            >
              <ToggleGroupItem value="light" aria-label="Light theme">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={currentMode === "light" ? "sun-active" : "sun"}
                    initial={{ rotate: -20, opacity: 0.5 }}
                    animate={{ rotate: 0, opacity: 1 }}
                    transition={{ duration: 0.18 }}
                    className="inline-flex motion-reduce:transition-none"
                  >
                    <Sun className="w-3.5 h-3.5" />
                  </motion.span>
                </AnimatePresence>
              </ToggleGroupItem>

              <ToggleGroupItem value="dark" aria-label="Dark theme">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={currentMode === "dark" ? "moon-active" : "moon"}
                    initial={{ rotate: 20, opacity: 0.5 }}
                    animate={{ rotate: 0, opacity: 1 }}
                    transition={{ duration: 0.18 }}
                    className="inline-flex motion-reduce:transition-none"
                  >
                    <Moon className="w-3.5 h-3.5" />
                  </motion.span>
                </AnimatePresence>
              </ToggleGroupItem>

              <ToggleGroupItem value="system" aria-label="System theme">
                <Monitor className="w-3.5 h-3.5" />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <span>
            Theme: {currentMode} ({resolvedTheme}) · Ctrl+Shift+L
          </span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
