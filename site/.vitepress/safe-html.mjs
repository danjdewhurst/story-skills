// The raw HTML a docs page may keep on the website, as inert as GitHub shows
// it. VitePress compiles each page as a Vue template, so raw HTML would
// otherwise run as written. This module imports nothing, so
// test/docs-site.test.js can check it without installing the site.

// HTML elements the docs may write. Anything else that looks like a tag,
// such as `<id>` in a sentence or a `<script>`, is text, as GitHub shows it.
const HTML_TAGS = new Set([
  "a", "abbr", "b", "blockquote", "br", "caption", "cite", "code", "dd", "del", "details", "div", "dl", "dt",
  "em", "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "ins", "kbd", "li",
  "mark", "ol", "p", "picture", "pre", "q", "s", "samp", "small", "source", "span", "strong", "sub",
  "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul", "var"
]);

// The attributes an allowed element keeps. Event handlers, styles, and Vue
// directives (`v-html`, `:href`, `@click`) are dropped, and a URL must pass
// safeUrl.
const ATTRIBUTES = new Set(["align", "alt", "class", "colspan", "dir", "height", "href", "id", "lang", "media", "name", "open", "rowspan", "src", "srcset", "start", "title", "type", "width"]);
const URL_ATTRIBUTES = new Set(["href", "src", "srcset"]);

// The schemes a URL attribute may name. Any other scheme, such as
// javascript:, vbscript:, or data:, drops the attribute. A URL with no
// scheme (a relative path, `/x`, `#x`, `?x`) is kept.
const ALLOWED_SCHEMES = new Set(["http", "https", "mailto"]);

// The named character references that decode to ASCII, from the HTML
// standard's table (every other one decodes to a character no scheme can
// hold, so a browser then reads the URL as relative, as safeUrl does).
// Each of them could spell a scheme or the colon that ends one, so each is
// decoded before the scheme is read. Only the legacy ones (amp, lt, gt,
// quot) work without their semicolon, and none of them can be in a scheme.
const ASCII_REFERENCES = {
  AMP: "&", DiacriticalGrave: "`", GT: ">", Hat: "^", LT: "<", NewLine: "\n", QUOT: "\"", Tab: "\t",
  UnderBar: "_", VerticalLine: "|", amp: "&", apos: "'", ast: "*", bne: "=⃥", bsol: "\\", colon: ":",
  comma: ",", commat: "@", dollar: "$", equals: "=", excl: "!", fjlig: "fj", grave: "`", gt: ">",
  lbrace: "{", lbrack: "[", lcub: "{", lowbar: "_", lpar: "(", lsqb: "[", lt: "<", midast: "*", num: "#",
  nvgt: ">⃒", nvlt: "<⃒", percnt: "%", period: ".", plus: "+", quest: "?", quot: "\"",
  rbrace: "}", rbrack: "]", rcub: "}", rpar: ")", rsqb: "]", semi: ";", sol: "/", verbar: "|", vert: "|"
};

// A character reference as a browser reads one in an attribute: a numeric
// one in decimal or hex, its semicolon optional, or a named one.
const CHARACTER_REFERENCE = /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z][A-Za-z0-9]*);)/g;

function decodeReferences(value) {
  return value.replace(CHARACTER_REFERENCE, (reference, hex, decimal, name) => {
    if (name !== undefined) {
      return Object.hasOwn(ASCII_REFERENCES, name) ? ASCII_REFERENCES[name] : reference;
    }
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number.parseInt(decimal, 10);
    // A browser reads 0, a surrogate, or a number past Unicode as U+FFFD,
    // and 0x80 to 0x9F as windows-1252: none of them ASCII.
    return code > 0 && code < 0x80 ? String.fromCharCode(code) : "�";
  });
}

// Whether a URL attribute's value is safe to keep, read as a browser reads
// it: character references decoded, then each tab and line break removed
// and the C0 controls and spaces at either end trimmed, as the URL parser
// does. Its scheme must be one ALLOWED_SCHEMES names, or it must have none.
// A test of the value as written would miss `&#106;avascript:` and
// `java&Tab;script:`, which a browser runs as javascript: URLs.
export function safeUrl(value) {
  const url = decodeReferences(value).replace(/[\t\n\r]/g, "").replace(/^[\u0000- ]+|[\u0000- ]+$/g, "");
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url);
  return scheme === null || ALLOWED_SCHEMES.has(scheme[1].toLowerCase());
}

function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Each tag in a run of raw HTML: an element the docs may use keeps its safe
// attributes, and anything else is escaped as text. Comments stay.
const RAW_TAG = /<!--[\s\S]*?-->|<\/?([a-z][a-z0-9-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|</gi;
const RAW_ATTRIBUTE = /([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;

// A raw HTML block holds text between its tags as well (`<div>` on one
// line, words on the next), which markdown's own text rule never sees. Vue
// would run a `{{ }}` there as an expression, with the page's `$el` and so
// its window in reach, so every `{{` in the result is written as character
// references, which Vue shows as text. Tags and attribute values get the
// same treatment.
export function safeHtml(html) {
  return safeTags(html).replace(/\{\{/g, "&#123;&#123;");
}

function safeTags(html) {
  return html.replace(RAW_TAG, (tag, name, attributes = "", selfClosing) => {
    if (tag.startsWith("<!--")) {
      return tag;
    }
    if (name === undefined || !HTML_TAGS.has(name.toLowerCase())) {
      return escapeHtml(tag);
    }
    if (tag.startsWith("</")) {
      return `</${name.toLowerCase()}>`;
    }
    const kept = [];
    for (const [, key, quoted] of attributes.matchAll(RAW_ATTRIBUTE)) {
      const lower = key.toLowerCase();
      const value = quoted === undefined ? "" : quoted.replace(/^["']|["']$/g, "");
      if (!ATTRIBUTES.has(lower) || (URL_ATTRIBUTES.has(lower) && !safeUrl(value))) {
        continue;
      }
      kept.push(quoted === undefined ? ` ${lower}` : ` ${lower}="${value.replace(/"/g, "&quot;")}"`);
    }
    return `<${name.toLowerCase()}${kept.join("")}${selfClosing ? " /" : ""}>`;
  });
}
