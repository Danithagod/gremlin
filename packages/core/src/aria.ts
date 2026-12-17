/**
 * Parser for accessibility snapshots (PRD v2 §10A.1). The web target stores the snapshot
 * text of every settled step; probes are evaluated against the parsed tree, never against
 * a live page, so checking is pure and can run again later over the whole recorded trace.
 *
 * Format (one node per line, two spaces per level):
 *   - role "accessible name" [attr] [attr=value]: inline text
 *   - /prop: value            (a property of the parent, e.g. /url)
 * The name, attributes and inline text are all optional. Nothing here knows about any
 * browser: the text is the whole interface.
 */

export interface AriaNode {
  role: string;
  name: string;
  /** Inline text after the colon: text content, or an input's value */
  text: string;
  attrs: Record<string, string | true>;
  props: Record<string, string>;
  children: AriaNode[];
  parent: AriaNode | null;
  /** Position in document order, for stable ordering of query results */
  order: number;
}

function unquote(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s) as string;
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/** Read a JSON-style quoted string starting at index i (which must be a quote). */
function readQuoted(s: string, i: number): { value: string; end: number } {
  let j = i + 1;
  while (j < s.length) {
    if (s[j] === "\\") j += 2;
    else if (s[j] === '"') break;
    else j++;
  }
  return { value: unquote(s.slice(i, j + 1)), end: j + 1 };
}

function parseLine(content: string): Omit<AriaNode, "children" | "parent" | "order" | "props"> {
  let i = 0;
  const roleMatch = /^[A-Za-z][\w-]*/.exec(content);
  const role = roleMatch ? roleMatch[0] : "text";
  i = roleMatch ? roleMatch[0].length : 0;
  let name = "";
  const attrs: Record<string, string | true> = {};
  const skipSpaces = () => {
    while (content[i] === " ") i++;
  };
  skipSpaces();
  if (content[i] === '"') {
    const q = readQuoted(content, i);
    name = q.value;
    i = q.end;
  } else if (content[i] === "/") {
    // A regex name (templates only); keep it as written.
    const end = content.indexOf("/", i + 1);
    name = end > i ? content.slice(i, end + 1) : "";
    i = end > i ? end + 1 : i;
  }
  skipSpaces();
  while (content[i] === "[") {
    const end = content.indexOf("]", i);
    if (end < 0) break;
    const body = content.slice(i + 1, end);
    const eq = body.indexOf("=");
    if (eq >= 0) attrs[body.slice(0, eq).trim()] = body.slice(eq + 1).trim();
    else attrs[body.trim()] = true;
    i = end + 1;
    skipSpaces();
  }
  let text = "";
  if (content[i] === ":") text = unquote(content.slice(i + 1));
  return { role, name, text, attrs };
}

/**
 * The snapshot is YAML: a line whose node text contains ": " is written as a single-quoted
 * scalar, `- 'row "setTheme (theme: Theme) => void"':` or `- 'cell "a: b"'`. Unwrap it to
 * the plain form so it parses like every other line (quotes inside are doubled: '').
 */
function yamlKey(content: string): string {
  if (!content.startsWith("'")) return content;
  let j = 1;
  while (j < content.length) {
    if (content[j] === "'" && content[j + 1] === "'") j += 2;
    else if (content[j] === "'") break;
    else j++;
  }
  if (j >= content.length) return content;
  return content.slice(1, j).replace(/''/g, "'") + content.slice(j + 1);
}

/** Parse snapshot text into a tree. The root has role "root" and holds the top-level nodes. */
export function parseAriaSnapshot(snapshot: string): AriaNode {
  const root: AriaNode = { role: "root", name: "", text: "", attrs: {}, props: {}, children: [], parent: null, order: 0 };
  const stack: { indent: number; node: AriaNode }[] = [{ indent: -1, node: root }];
  let order = 1;
  for (const rawLine of snapshot.split(/\r?\n/)) {
    const m = /^(\s*)- (.*)$/.exec(rawLine);
    if (!m) continue;
    const indent = m[1]!.length;
    const content = yamlKey(m[2]!);
    while (stack.length > 1 && stack[stack.length - 1]!.indent >= indent) stack.pop();
    const parent = stack[stack.length - 1]!.node;
    if (content.startsWith("/")) {
      const colon = content.indexOf(":");
      if (colon > 0) parent.props[content.slice(1, colon)] = unquote(content.slice(colon + 1));
      continue;
    }
    const parsed = parseLine(content);
    const node: AriaNode = { ...parsed, props: {}, children: [], parent, order: order++ };
    parent.children.push(node);
    stack.push({ indent, node });
  }
  return root;
}

/** All visible text of a node and its descendants: names and inline text, in document order. */
export function nodeText(node: AriaNode): string {
  const parts: string[] = [];
  const walk = (n: AriaNode) => {
    if (n.role !== "root") {
      if (n.name) parts.push(n.name);
      if (n.text && n.text !== n.name) parts.push(n.text);
    }
    // A named container's name usually repeats its children's text; skip children then.
    if (n.name && n.children.length && n.role !== "root" && ["row", "cell", "link", "button", "listitem", "option"].includes(n.role)) return;
    for (const c of n.children) walk(c);
  };
  walk(node);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function descendants(node: AriaNode): AriaNode[] {
  const out: AriaNode[] = [];
  const walk = (n: AriaNode) => {
    for (const c of n.children) {
      out.push(c);
      walk(c);
    }
  };
  walk(node);
  return out;
}

export function nextSibling(node: AriaNode): AriaNode | null {
  if (!node.parent) return null;
  const siblings = node.parent.children;
  return siblings[siblings.indexOf(node) + 1] ?? null;
}
