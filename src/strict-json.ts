/** Accept UTF-8 (with one optional leading BOM), never replacement characters
 * introduced by silently repairing malformed input bytes. */
export function decodeUtf8(bytes: Uint8Array): string {
  try { return new TextDecoder("utf-8", {fatal:true}).decode(bytes); }
  catch { throw new Error("输入不是有效的 UTF-8"); }
}

/** A reviver is too late: JSON.parse has already merged duplicate names.
 * Scan the original text, comparing decoded property names per object, then
 * let the native parser validate the full syntax. No eval, no schema guesses. */
export function parseStrictJson(input: string | Uint8Array): unknown {
  const text = typeof input === "string" ? input : decodeUtf8(input);
  const stack: (Set<string> | null)[] = [];
  const invalid = () => new Error("JSON 格式无效");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{" || c === "[") {
      if (stack.length >= 256) throw new Error("JSON 嵌套层数超过 256");
      stack.push(c === "{" ? new Set<string>() : null);
    } else if (c === "}" || c === "]") {
      if (!stack.length || (stack.pop() === null) !== (c === "]")) throw invalid();
    } else if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\") i++; // Skip one escaped character, including escaped quotes.
      }
      if (i >= text.length) throw invalid();
      let next = i + 1;
      while (next < text.length && " \n\r\t".includes(text[next])) next++;
      if (text[next] !== ":") continue;
      const keys = stack.at(-1);
      if (!keys) throw invalid();
      let key: string;
      try { key = JSON.parse(text.slice(start, i + 1)); }
      catch { throw invalid(); }
      if (keys.has(key)) throw new Error("JSON 含重复字段，拒绝读取（位置 " + (start + 1) + "）");
      keys.add(key);
    }
  }
  // Avoid including input excerpts (model data, project details) in errors.
  try { return JSON.parse(text); }
  catch { throw invalid(); }
}
