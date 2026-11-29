import type { Parser as TreeSitterParser, Tree } from "web-tree-sitter";

let parserPromise: Promise<TreeSitterParser> | null = null;

/**
 * Lazily initializes web-tree-sitter and loads tree-sitter-cpp.wasm from /public/wasm.
 * Safe to call multiple times; caches the initialized parser singleton.
 */
export async function getCppParser(): Promise<TreeSitterParser> {
  if (typeof window === "undefined") {
    throw new Error("getCppParser can only be called in the browser.");
  }
  if (!parserPromise) {
    parserPromise = (async () => {
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      const { Parser, Language } = await import("web-tree-sitter");
      await Parser.init({
        locateFile(scriptName: string) {
          if (scriptName.endsWith(".wasm")) {
            return `${base}/wasm/web-tree-sitter.wasm`;
          }
          return `${base}/wasm/${scriptName}`;
        },
      });
      const parser = new Parser();
      const cppLang = await Language.load(`${base}/wasm/tree-sitter-cpp.wasm`);
      parser.setLanguage(cppLang);
      return parser;
    })();
  }
  return parserPromise;
}

export async function parseCppClient(source: string): Promise<Tree | null> {
  const parser = await getCppParser();
  return parser.parse(source);
}
