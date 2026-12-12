import { describe, expect, it } from "vitest";
import { renderLegacyParts } from "../../../src/bot/render/legacy-html.js";
import { PLAIN_MAX_PART_CHARS } from "../../../src/bot/render/limits.js";

describe("legacy HTML rendering", () => {
  it("renders headings, links, lists, quotes, and tables using classic tags", () => {
    const parts = renderLegacyParts("# Heading\n\n**bold** and *italic* [link](https://example.com/?a=1&b=2)\n\n> quote\n\n- one\n- two\n\n| A | B |\n| --- | --- |\n| x | y |");
    const html = parts.map((part) => part.legacyHtml).join("\n");
    expect(html).toContain("<b>Heading</b>");
    expect(html).toContain("<b>bold</b>");
    expect(html).toContain("<i>italic</i>");
    expect(html).toContain('<a href="https://example.com/?a=1&amp;b=2">link</a>');
    expect(html).toContain("<blockquote>quote</blockquote>");
    expect(html).toContain("- one");
    expect(html).toContain("- two");
    expect(html).toContain("<pre>A | B");
    expect(parts.every((part) => part.blocks.length === 0)).toBe(true);
  });

  it("preserves code characters and language across UTF-16-safe splits", () => {
    const code = "  echo '<&>' \\ ` 😀\n".repeat(420) + "  end";
    const parts = renderLegacyParts("```bash\n" + code + "\n```");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((part) => part.fallbackText).join("")).toBe(code);
    for (const part of parts) {
      expect(part.fallbackText.length).toBeLessThanOrEqual(PLAIN_MAX_PART_CHARS);
      expect(part.legacyHtml).toMatch(/^<pre><code class="language-bash">[\s\S]*<\/code><\/pre>$/);
      expect(part.legacyHtml).toContain("&lt;&amp;&gt;");
    }
  });

  it("does not nest classic code inside styling and escapes literal HTML", () => {
    const html = renderLegacyParts("**before `<x>&` after**\n\n<script>alert(1)</script>")
      .map((part) => part.legacyHtml).join("\n");
    expect(html).toContain("<b>before </b><code>&lt;x&gt;&amp;</code><b> after</b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("keeps list items compact, including nested lists and inline code", () => {
    const html = renderLegacyParts("- Run `pwd`\n  - nested\n- next")[0]?.legacyHtml;
    expect(html).toBe("- Run <code>pwd</code>\n  - nested\n- next");
  });

  it("handles unfinished fenced code without switching to rich messages", () => {
    const parts = renderLegacyParts("```sh\necho hi");
    expect(parts[0]?.legacyHtml).toBe('<pre><code class="language-sh">echo hi</code></pre>');
    expect(parts[0]?.blocks).toEqual([]);
  });
});
