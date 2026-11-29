export type ResolvedThemeMode = "light" | "dark";

export interface ThemePalette {
  background: string;
  surface: string;
  surfaceRaised: string;
  surfaceSunken: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentForeground: string;
  accentSoft: string;
  accentSoftText: string;
  ring: string;
  canvasDotGrid: string;
  codeBg: string;
  codeLineHighlight: string;
  codeGutter: string;
  codeSelection: string;
  codeKeyword: string;
  codeType: string;
  codeNumber: string;
  codeString: string;
  codeComment: string;
  codeFunction: string;
  codeOperator: string;
  condTrue: string;
  condTrueBg: string;
  condFalse: string;
  condFalseBg: string;
  condSkipped: string;
  memPointer: string;
  memUpdated: string;
  memFreed: string;
  flowEdge: string;
}

export const LIGHT_PALETTE: ThemePalette = {
  background: "#FAF7F2",
  surface: "#FFFFFF",
  surfaceRaised: "#FFFFFF",
  surfaceSunken: "#F3EDE2",
  border: "#E7E0D5",
  borderStrong: "#D5CBB9",
  text: "#1F2937",
  textMuted: "#525B68",
  textFaint: "#68707D",
  accent: "#C94F35",
  accentForeground: "#FFFFFF",
  accentSoft: "#FDECE7",
  accentSoftText: "#A83B24",
  ring: "#C94F35",
  canvasDotGrid: "#DDD4C6",
  codeBg: "#FFFFFF",
  codeLineHighlight: "#FAF7F2",
  codeGutter: "#FAF7F2",
  codeSelection: "#FDE6DF",
  codeKeyword: "#B93D26",
  codeType: "#1F6F52",
  codeNumber: "#295AC2",
  codeString: "#9A4A06",
  codeComment: "#68707D",
  codeFunction: "#7C3AED",
  codeOperator: "#525B68",
  condTrue: "#1F6F52",
  condTrueBg: "#ECFDF5",
  condFalse: "#B9324A",
  condFalseBg: "#FFF1F2",
  condSkipped: "#68707D",
  memPointer: "#295AC2",
  memUpdated: "#C94F35",
  memFreed: "#B9324A",
  flowEdge: "#CBD5E1",
};

export const DARK_PALETTE: ThemePalette = {
  background: "#0B0E14",
  surface: "#121620",
  surfaceRaised: "#181E2B",
  surfaceSunken: "#080A0F",
  border: "#232B3B",
  borderStrong: "#323D52",
  text: "#ECEFF4",
  textMuted: "#A0ABBE",
  textFaint: "#8491A6",
  accent: "#E87A61",
  accentForeground: "#0B0E14",
  accentSoft: "#2E1917",
  accentSoftText: "#F7A694",
  ring: "#E87A61",
  canvasDotGrid: "#232B3B",
  codeBg: "#121620",
  codeLineHighlight: "#181E2B",
  codeGutter: "#0E121B",
  codeSelection: "#3A221E",
  codeKeyword: "#F28B74",
  codeType: "#5EEAD4",
  codeNumber: "#7DD3FC",
  codeString: "#FBBF24",
  codeComment: "#8491A6",
  codeFunction: "#C4B5FD",
  codeOperator: "#A0ABBE",
  condTrue: "#34D399",
  condTrueBg: "#0F2922",
  condFalse: "#FB7185",
  condFalseBg: "#2D141C",
  condSkipped: "#8491A6",
  memPointer: "#60A5FA",
  memUpdated: "#F59E0B",
  memFreed: "#FB7185",
  flowEdge: "#334155",
};

export function getMonacoThemeName(resolvedTheme: string | undefined): "memlens-dark" | "memlens-warm-paper" {
  return resolvedTheme === "dark" ? "memlens-dark" : "memlens-warm-paper";
}
