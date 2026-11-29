import { describe, expect, it } from "vitest";
import {
  DARK_PALETTE,
  LIGHT_PALETTE,
  getMonacoThemeName,
  type ThemePalette,
} from "../theme-colors";
import { cycleThemeMode } from "@/components/ThemeToggle";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

function assertAaContrast(name: string, p: ThemePalette) {
  const pairs: Array<{ label: string; fg: string; bg: string; min: number }> = [
    { label: "text on background", fg: p.text, bg: p.background, min: 4.5 },
    { label: "text on surface", fg: p.text, bg: p.surface, min: 4.5 },
    { label: "textMuted on background", fg: p.textMuted, bg: p.background, min: 4.5 },
    { label: "textMuted on surface", fg: p.textMuted, bg: p.surface, min: 4.5 },
    { label: "textFaint on background", fg: p.textFaint, bg: p.background, min: 4.5 },
    { label: "accentForeground on accent", fg: p.accentForeground, bg: p.accent, min: 4.5 },
    { label: "accentSoftText on accentSoft", fg: p.accentSoftText, bg: p.accentSoft, min: 4.5 },
    { label: "condTrue on condTrueBg", fg: p.condTrue, bg: p.condTrueBg, min: 4.5 },
    { label: "condFalse on condFalseBg", fg: p.condFalse, bg: p.condFalseBg, min: 4.5 },
    { label: "memPointer on surface", fg: p.memPointer, bg: p.surface, min: 4.5 },
  ];

  for (const pair of pairs) {
    const ratio = contrastRatio(pair.fg, pair.bg);
    expect(
      ratio,
      `${name} ${pair.label} (${pair.fg} on ${pair.bg}) = ${ratio.toFixed(2)}:1`
    ).toBeGreaterThanOrEqual(pair.min);
  }
}

describe("Theme contrast, Monaco theme mapping & ThemeToggle cycling", () => {
  it("meets WCAG AA contrast (>= 4.5:1) for all semantic pairs in Light theme", () => {
    assertAaContrast("light", LIGHT_PALETTE);
  });

  it("meets WCAG AA contrast (>= 4.5:1) for all semantic pairs in Dark theme", () => {
    assertAaContrast("dark", DARK_PALETTE);
  });

  it("maps resolvedTheme to the exact Monaco theme name", () => {
    expect(getMonacoThemeName("light")).toBe("memlens-warm-paper");
    expect(getMonacoThemeName(undefined)).toBe("memlens-warm-paper");
    expect(getMonacoThemeName("dark")).toBe("memlens-dark");
  });

  it("cycles ThemeToggle modes Light -> Dark -> System -> Light", () => {
    expect(cycleThemeMode("light")).toBe("dark");
    expect(cycleThemeMode("dark")).toBe("system");
    expect(cycleThemeMode("system")).toBe("light");
    expect(cycleThemeMode(undefined)).toBe("light");
  });
});
