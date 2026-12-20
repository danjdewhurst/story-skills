import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { assertSafeFrontmatter, safeHtml, safeSrcset, safeUrl } from "../site/.vitepress/safe-html.mjs";

// The documentation website (site/) builds every page in docs/, but its
// sidebar and nav are written by hand in site/.vitepress/config.mjs, and
// VitePress checks neither. These tests keep them in step with docs/, so a
// new page is never left out of the sidebar and a renamed one never leaves
// a dead entry. The config is read as text: its imports (vitepress) are
// only installed in site/.
const repoRoot = path.join(import.meta.dir, "..");
const config = fs.readFileSync(path.join(repoRoot, "site", ".vitepress", "config.mjs"), "utf8");

// The page a site link names: "/" is the docs index, and "/cli-reference"
// is docs/cli-reference.md.
function pageFile(link) {
  return link === "/" ? "README.md" : `${link.slice(1)}.md`;
}

function siteLinks(source) {
  return [...source.matchAll(/\blink: "(\/[^"]*)"/g)].map((match) => match[1]);
}

describe("docs site", () => {
  const pages = fs.readdirSync(path.join(repoRoot, "docs")).filter((name) => name.endsWith(".md")).sort();
  const sidebar = config.slice(config.indexOf("sidebar: ["), config.indexOf("outline:"));

  test("the sidebar names every page in docs/ once, and no other", () => {
    const groups = config.slice(0, config.indexOf("export default"));
    const linked = [...siteLinks(groups), ...siteLinks(sidebar)].map(pageFile);
    expect([...linked].sort()).toEqual(pages);
    expect(new Set(linked).size).toBe(linked.length);
  });

  test("every nav link names a page in docs/", () => {
    const nav = config.slice(config.indexOf("nav: ["), config.indexOf("sidebar: ["));
    const links = siteLinks(nav);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect({ link, page: pages.includes(pageFile(link)) }).toEqual({ link, page: true });
    }
  });

  test("both docs workflow triggers watch every SVG the theme imports", () => {
    const theme = path.join(repoRoot, "site", ".vitepress", "theme");
    const source = fs.readFileSync(path.join(theme, "index.js"), "utf8");
    const imports = [...source.matchAll(/from "(\.\.?\/[^"]+\.svg)"/g)];
    expect(imports.length).toBeGreaterThan(0);
    const workflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "docs-site.yml"), "utf8");
    const triggers = workflow.split("  workflow_dispatch:")[0].split("  pull_request:");
    expect(triggers).toHaveLength(2);
    for (const [, specifier] of imports) {
      const file = path.resolve(theme, specifier);
      expect(fs.statSync(file).isFile()).toBe(true);
      const asset = path.relative(repoRoot, file).split(path.sep).join("/");
      for (const trigger of triggers) {
        expect(trigger).toContain(`- "${asset}"`);
      }
    }
  });

  test("the site build reads docs/ and the workflow publishes what it builds", () => {
    expect(config).toContain('srcDir: "../docs"');
    const workflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "docs-site.yml"), "utf8");
    expect(workflow).toContain("path: site/.vitepress/dist");
    expect(workflow).toContain("npm ci --ignore-scripts");
    expect(workflow).toContain("node scripts/check-html-filter.mjs");
  });

  test("docs pages use no frontmatter, and the site refuses any frontmatter", () => {
    for (const page of pages) {
      const source = fs.readFileSync(path.join(repoRoot, "docs", page), "utf8");
      expect({ page, frontmatter: source.startsWith("---\n") }).toEqual({ page, frontmatter: false });
    }
    for (const frontmatter of [
      { head: [["script", {}, "alert(1)"]] },
      { layout: "home" },
      { hero: { name: "<script>alert(1)</script>" } },
      { features: [{ title: "<img src=x onerror=alert(1)>" }] }
    ]) {
      expect(() => assertSafeFrontmatter(frontmatter, "fixture.md")).toThrow(/frontmatter is not allowed/);
    }
    expect(() => assertSafeFrontmatter({}, "fixture.md")).not.toThrow();
    expect(config).toContain('import { safeHtml, assertSafeFrontmatter } from "./safe-html.mjs";');
    expect(config).toContain("transformPageData(pageData)");
    expect(config).toContain("assertSafeFrontmatter(pageData.frontmatter, pageData.relativePath)");
  });
});

// The raw HTML a page keeps on the site (site/.vitepress/safe-html.mjs).
// VitePress compiles a page as a Vue template, which decodes character
// references in an attribute, so `&#106;avascript:` reaches the page as a
// javascript: URL: the check must read a value as a browser does.
describe("docs site raw HTML", () => {
  test("both raw HTML rules go through safeHtml", () => {
    expect(config).toContain('import { safeHtml, assertSafeFrontmatter } from "./safe-html.mjs";');
    expect(config).toContain("md.renderer.rules.html_inline = (tokens, index) => safeHtml(tokens[index].content);");
    expect(config).toContain("md.renderer.rules.html_block = (tokens, index) => safeHtml(tokens[index].content);");
  });

  const scripted = [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "  javascript:alert(1)",
    "\u0001javascript:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html,<script>alert(1)</script>",
    // Character references a browser decodes before it reads the URL.
    "&#106;avascript:alert(1)",
    "&#106avascript:alert(1)",
    "&#x6A;avascript:alert(1)",
    "&#X6a;avascript:alert(1)",
    "&#0000106;avascript:alert(1)",
    "javascript&colon;alert(1)",
    "javascript&#58;alert(1)",
    "javascript&#x3a;alert(1)",
    "&#32;javascript:alert(1)",
    // Tabs and line breaks the URL parser drops, written or as references.
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "java&#9;script:alert(1)",
    "java&Tab;script:alert(1)",
    "java&NewLine;script:alert(1)",
    "java&#13;script:alert(1)"
  ];

  test("drops a URL attribute that names a scheme other than http, https, or mailto", () => {
    for (const url of scripted) {
      expect({ url, safe: safeUrl(url) }).toEqual({ url, safe: false });
      for (const attribute of ["href", "src", "srcset"]) {
        const element = attribute === "href" ? "a" : "img";
        const html = safeHtml(`<${element} ${attribute}="${url}" title="t">`);
        expect({ url, html }).toEqual({ url, html: `<${element} title="t">` });
      }
    }
    expect(safeHtml("<a href=javascript:alert(1)>x</a>")).toBe("<a>x</a>");
    expect(safeHtml("<a href='&#106;avascript:alert(1)'>x</a>")).toBe("<a>x</a>");
  });

  test("keeps web, mailto, and relative URLs as written", () => {
    const kept = [
      "https://github.com/danjdewhurst/story-skills",
      "HTTP://example.com/",
      "mailto:writer@example.com",
      "https://example.com/?a=1&amp;b=2",
      "../assets/logo.png",
      "/story-skills/getting-started",
      "#defaults-and-severity-from-storymd",
      "?tab=readme",
      "getting-started.md#1-download-the-skills",
      "images/a.png 1x, images/b.png 2x",
      ""
    ];
    for (const url of kept) {
      expect({ url, safe: safeUrl(url) }).toEqual({ url, safe: true });
    }
    expect(safeHtml('<a href="https://example.com/?a=1&amp;b=2">x</a>')).toBe('<a href="https://example.com/?a=1&amp;b=2">x</a>');
    expect(safeHtml('<img src="../assets/logo.png" alt="Logo" />')).toBe('<img src="../assets/logo.png" alt="Logo" />');
  });

  test("checks each image address in a srcset, not only the first", () => {
    const scriptedLists = [
      "a.png 1x, javascript:alert(1) 2x",
      "a.png 1x,javascript:alert(1) 2x",
      "a.png, javascript:alert(1)",
      "a.png 1x, &#106;avascript:alert(1) 2x",
      "a.png 1x&comma; javascript:alert(1) 2x",
      "https://example.com/a.png 1x,\n  data:image/svg+xml,x 2x",
      "a.png 1x, b.png 2x, vbscript:x 3x"
    ];
    for (const list of scriptedLists) {
      expect({ list, safe: safeSrcset(list) }).toEqual({ list, safe: false });
      expect({ list, html: safeHtml(`<img srcset="${list}" alt="a">`) }).toEqual({ list, html: '<img alt="a">' });
    }
    const keptLists = [
      "images/a.png 1x, images/b.png 2x",
      "https://example.com/a.png 480w, /b.png 800w",
      "a.png,b.png 2x",
      "a.png 1x (javascript:x), b.png 2x",
      ""
    ];
    for (const list of keptLists) {
      expect({ list, safe: safeSrcset(list) }).toEqual({ list, safe: true });
    }
    expect(safeHtml('<source srcset="a.png 1x, b.png 2x" media="(min-width: 40em)">')).toBe('<source srcset="a.png 1x, b.png 2x" media="(min-width: 40em)">');
  });

  test("reads a long run of spaces or commas inside a URL in linear time", () => {
    const url = `https://example.com/${" ".repeat(200_000)}x`;
    const start = performance.now();
    expect(safeUrl(url)).toBe(true);
    expect(safeSrcset(url)).toBe(true);
    expect(safeSrcset(`a${",".repeat(200_000)}x`)).toBe(true);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test("reads failed raw HTML tags and comments in linear time", () => {
    const tags = "<a x".repeat(40_000);
    const quotes = '<a title="x'.repeat(20_000);
    const comments = "<!--".repeat(40_000);
    const start = performance.now();
    expect(safeHtml(tags)).toBe("&lt;a x".repeat(40_000));
    expect(safeHtml(quotes)).toBe('&lt;a title="x'.repeat(20_000));
    expect(safeHtml(comments)).toBe("&lt;!--".repeat(40_000));
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test("escapes elements it does not allow and drops handlers, styles, and Vue directives", () => {
    expect(safeHtml("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(safeHtml('<img src="a.png" onerror="alert(1)" style="x" v-html="y" :href="z" @click="w">')).toBe('<img src="a.png">');
    expect(safeHtml('<span title="{{ secret }}">')).toBe('<span title="&#123;&#123; secret }}">');
    expect(safeHtml("<!-- kept -->")).toBe("<!-- kept -->");
  });

  // Vue and a browser end a comment at `<!-->` or `<!--->`, so the markup
  // after it would reach the page unfiltered. A browser also ends one at
  // `--!>`, which the filter refuses as a precaution.
  test("escapes a comment that Vue would end early", () => {
    const early = [
      "<!--><img src=x onerror=alert(1)>-->",
      "<!---><img src=x onerror=alert(1)>-->",
      "<!-- a --!><img src=x onerror=alert(1)>-->",
      '<!--><a href="javascript:alert(1)">x</a>-->'
    ];
    for (const comment of early) {
      const html = safeHtml(comment);
      expect({ comment, html }).toEqual({ comment, html: html.replace(/</g, "") });
      expect(html.startsWith("&lt;!--")).toBe(true);
    }
    expect(safeHtml("<!-- a -> b --- c -->")).toBe("<!-- a -> b --- c -->");
    expect(safeHtml("<!-- {{ x }} -->")).toBe("<!-- &#123;&#123; x }} -->");
  });

  test("the site turns off markdown-it-attrs", () => {
    expect(config).toContain("attrs: { disable: true }");
  });

  // An HTML block carries the text between its tags, which markdown's own
  // text rule never sees; Vue would run it as an expression with the page's
  // window in reach through $el.
  test("writes every {{ in a raw HTML block as text, so Vue never runs it", () => {
    const block = "<div>\nIt said {{ $el.ownerDocument.defaultView.alert(1) }} here\n</div>";
    expect(safeHtml(block)).toBe("<div>\nIt said &#123;&#123; $el.ownerDocument.defaultView.alert(1) }} here\n</div>");
    expect(safeHtml("<details>\n<summary>{{ 7 * 7 }}</summary>\n{{{ x }}}\n</details>")).toBe("<details>\n<summary>&#123;&#123; 7 * 7 }}</summary>\n&#123;&#123;{ x }}}\n</details>");
    expect(safeHtml("<script>{{ x }}</script>")).toBe("&lt;script&gt;&#123;&#123; x }}&lt;/script&gt;");
    expect(safeHtml("<div>\n{\n{ x }}\n</div>")).toBe("<div>\n{\n{ x }}\n</div>");
  });
});
