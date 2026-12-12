import { parseAssistantTelegramBlocks } from "./block-parser.js";
import { buildAlignedTableText, plainListItemMarker, toBlockPlainText } from "./block-plain-text.js";
import type { AssistantMarkdownSource } from "./assistant-file-links.js";
import { PLAIN_MAX_PART_CHARS } from "./limits.js";
import { splitTextIntoChunks } from "./text-splitter.js";
import type { InlineNode, TelegramBlock, TelegramRenderedPart } from "./types.js";

interface Run {
  text: string;
  tags: Tag[];
}

interface Tag {
  open: string;
  close: string;
}

interface LegacyBlock {
  runs: Run[];
  quote?: boolean;
  separator?: string;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function tag(name: string): Tag {
  return { open: `<${name}>`, close: `</${name}>` };
}

function addTag(tags: Tag[], next: Tag): Tag[] {
  return tags.some((existing) => existing.open === next.open) ? tags : [...tags, next];
}

function validLink(url: string): boolean {
  if (/\s/.test(url)) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
      return Boolean(host) && host !== "localhost" && !host.endsWith(".localhost") &&
        !host.startsWith("127.") && host !== "0.0.0.0" && host !== "[::1]";
    }
    return parsed.protocol === "tg:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

function inlineRuns(nodes: InlineNode[], tags: Tag[] = []): Run[] {
  return nodes.flatMap((node): Run[] => {
    switch (node.type) {
      case "text":
        return [{ text: node.text, tags }];
      case "math":
        return [{ text: `$${node.expression}$`, tags }];
      case "code":
        // Telegram does not allow code to overlap formatting entities.
        return [{ text: node.text, tags: [tag("code")] }];
      case "link": {
        const canLink = validLink(node.url) && !tags.some((entry) => entry.open.startsWith("<a "));
        const children = inlineRuns(node.text, canLink
          ? [...tags, { open: `<a href="${escapeHtml(node.url)}">`, close: "</a>" }]
          : tags);
        if ((!canLink || !children.some((run) => run.tags.some((entry) => entry.open.startsWith("<a ")))) && children.map((run) => run.text).join("") !== node.url) {
          children.push({ text: ` (${node.url})`, tags });
        }
        return children;
      }
      case "bold":
      case "italic":
      case "strike":
      case "underline":
      case "spoiler": {
        const names = { bold: "b", italic: "i", strike: "s", underline: "u", spoiler: "tg-spoiler" };
        return inlineRuns(node.children, addTag(tags, tag(names[node.type])));
      }
      case "subscript":
      case "superscript":
      case "marked":
        return inlineRuns(node.children, tags);
    }
  });
}

function preRun(text: string, language?: string): Run {
  const safeLanguage = language && /^[a-zA-Z0-9_+#.-]+$/.test(language) ? language : undefined;
  return {
    text,
    tags: [{ open: safeLanguage ? `<pre><code class="language-${safeLanguage}">` : "<pre>",
      close: safeLanguage ? "</code></pre>" : "</pre>" }],
  };
}

function hasCode(runs: Run[]): boolean {
  return runs.some((run) => run.tags.some((entry) => entry.open === "<code>" || entry.open.startsWith("<pre>")));
}

function hasPre(runs: Run[]): boolean {
  return runs.some((run) => run.tags.some((entry) => entry.open.startsWith("<pre>")));
}

function blockRuns(block: TelegramBlock, listDepth = 0): LegacyBlock[] {
  switch (block.type) {
    case "paragraph":
    case "heading":
      return [{ runs: inlineRuns(block.inlines, block.type === "heading" ? [tag("b")] : []) }];
    case "code":
      return [{ runs: [preRun(block.text, block.language)] }];
    case "table":
      return [{ runs: [preRun(buildAlignedTableText(block.rows))] }];
    case "blockquote":
      return block.blocks.flatMap((inner) => blockRuns(inner, listDepth)).map((child) =>
        hasCode(child.runs)
          ? { runs: [{ text: "> ", tags: [] }, ...child.runs] }
          : { ...child, quote: true });
    case "list": {
      const items = block.items.flatMap((item, index): LegacyBlock[] => {
        const marker = "  ".repeat(listDepth) +
          plainListItemMarker(item, index, block.ordered, block.start ?? 1);
        const children = item.blocks.flatMap((inner) =>
          blockRuns(inner, inner.type === "list" ? listDepth + 1 : listDepth),
        );
        const markerRun: Run = { text: marker, tags: [] };
        const first = children[0];
        if (!first) return [{ runs: [markerRun] }];
        if (first.quote || hasPre(first.runs) || item.blocks[0]?.type === "list") {
          return [{ runs: [markerRun] }, ...children];
        }
        return [{ runs: [markerRun, ...first.runs] }, ...children.slice(1)];
      });
      return items.map((item, index) => index ? { ...item, separator: "\n" } : item);
    }
    case "math":
      return [{ runs: [{ text: `$$${block.expression}$$`, tags: [] }] }];
    default:
      return [{ runs: [{ text: toBlockPlainText(block), tags: [] }] }];
  }
}

function renderRun(run: Run, text: string): string {
  return run.tags.map((entry) => entry.open).join("") + escapeHtml(text) +
    [...run.tags].reverse().map((entry) => entry.close).join("");
}

/** Split visible text, not HTML. Every fragment gets its own balanced tags. */
export function renderLegacyParts(
  markdown: string,
  source: AssistantMarkdownSource = { text: markdown },
): TelegramRenderedPart[] {
  const blocks = parseAssistantTelegramBlocks(markdown, true, source).flatMap((block) => blockRuns(block));
  const parts: TelegramRenderedPart[] = [];
  let text = "";
  let html = "";
  let runCount = 0;
  const flush = () => {
    if (text) parts.push({ blocks: [], source: "plain", fallbackText: text, legacyHtml: html });
    text = "";
    html = "";
    runCount = 0;
  };

  for (const block of blocks) {
    const runs = block.runs.filter((run) => run.text.length > 0);
    if (!runs.length) continue;
    const blockLength = runs.reduce((sum, run) => sum + run.text.length, 0);
    // Keep ordinary blocks together where possible. Quotes must start on a new line.
    const separator = block.separator ?? "\n\n";
    if (text && (blockLength + text.length + separator.length > PLAIN_MAX_PART_CHARS || runCount + runs.length > 40)) flush();
    if (text) {
      text += separator;
      html += separator;
    }

    let quoteOpen = false;
    const closeQuote = () => {
      if (quoteOpen) html += "</blockquote>";
      quoteOpen = false;
    };
    for (const run of runs) {
      for (const chunk of splitTextIntoChunks(run.text, PLAIN_MAX_PART_CHARS)) {
        if (text && (text.length + chunk.length > PLAIN_MAX_PART_CHARS || runCount >= 40)) {
          closeQuote();
          flush();
        }
        if (block.quote && !quoteOpen) {
          html += "<blockquote>";
          quoteOpen = true;
        }
        text += chunk;
        html += renderRun(run, chunk);
        runCount++;
      }
    }
    closeQuote();
  }
  flush();
  return parts;
}
