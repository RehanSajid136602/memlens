export interface GutterControlArrow {
  id: string;
  kind: "loop-back" | "if-else";
  fromLine: number;
  toLine: number;
}

/**
 * Extracts loop-back (closing brace -> loop header) and if->else split arrows
 * from C++ source lines for rendering in the Monaco gutter SVG overlay.
 */
export function extractGutterControlArrows(code: string): GutterControlArrow[] {
  const lines = code.split("\n");
  const arrows: GutterControlArrow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const lineNum = i + 1;

    if (/^(?:for|while)\s*\(/.test(trimmed)) {
      let depth = 0;
      let opened = false;
      for (let j = i; j < lines.length; j++) {
        for (const ch of lines[j]) {
          if (ch === "{") {
            depth++;
            opened = true;
          } else if (ch === "}") {
            depth--;
            if (opened && depth === 0) {
              arrows.push({
                id: `loop-${lineNum}-${j + 1}`,
                kind: "loop-back",
                fromLine: j + 1,
                toLine: lineNum,
              });
              break;
            }
          }
        }
        if (opened && depth === 0) break;
      }
    } else if (/^(?:\}\s*else\s+)?if\s*\(/.test(trimmed)) {
      let depth = 0;
      let opened = false;
      for (let j = i; j < lines.length; j++) {
        for (const ch of lines[j]) {
          if (ch === "{") {
            depth++;
            opened = true;
          } else if (ch === "}") {
            depth--;
            if (opened && depth === 0) {
              const sameLineElse = /\belse\b/.test(lines[j]);
              const nextLineElse =
                j + 1 < lines.length && /^\s*else\b/.test(lines[j + 1]);
              if (sameLineElse) {
                arrows.push({
                  id: `ifelse-${lineNum}-${j + 1}`,
                  kind: "if-else",
                  fromLine: lineNum,
                  toLine: j + 1,
                });
              } else if (nextLineElse) {
                arrows.push({
                  id: `ifelse-${lineNum}-${j + 2}`,
                  kind: "if-else",
                  fromLine: lineNum,
                  toLine: j + 2,
                });
              }
              break;
            }
          }
        }
        if (opened && depth === 0) break;
      }
    }
  }

  return arrows;
}
