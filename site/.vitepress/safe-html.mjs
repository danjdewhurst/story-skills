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
// safeUrl (or safeSrcset, for each address in a srcset).
const ATTRIBUTES = new Set(["align", "alt", "class", "colspan", "dir", "height", "href", "id", "lang", "media", "name", "open", "rowspan", "src", "srcset", "start", "title", "type", "width"]);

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
// and the C0 controls and spaces at its start skipped, as the URL parser
// does. Its scheme must be one ALLOWED_SCHEMES names, or it must have none.
// A test of the value as written would miss `&#106;avascript:` and
// `java&Tab;script:`, which a browser runs as javascript: URLs.
export function safeUrl(value) {
  return allowedUrl(decodeReferences(value));
}

// Whether every image address in a srcset value is safe to keep. A browser
// reads each candidate's address on its own, so a check of the whole value
// as one URL would see only the first. The whole value must pass as one URL
// too, so the check does not rest on this split alone.
export function safeSrcset(value) {
  const decoded = decodeReferences(value);
  return allowedUrl(decoded) && srcsetUrls(decoded).every(allowedUrl);
}

// The skip is a loop, not a regex: a regex trim of the end, `[\u0000- ]+$`,
// retries from each character of a long run of spaces inside a URL. The
// end does not change the scheme, so it is not trimmed.
function allowedUrl(decoded) {
  const url = decoded.replace(/[\t\n\r]/g, "");
  let start = 0;
  while (start < url.length && url.charCodeAt(start) <= 0x20) {
    start += 1;
  }
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url.slice(start));
  return scheme === null || ALLOWED_SCHEMES.has(scheme[1].toLowerCase());
}

// The address of each image candidate in a decoded srcset value, split as
// the HTML standard's srcset parser splits it: an address runs to the next
// whitespace and loses any commas at its end, and its descriptors run to the
// next comma that is not inside parentheses.
const SRCSET_SPACE = new Set(["\t", "\n", "\f", "\r", " "]);

function srcsetUrls(text) {
  const urls = [];
  let index = 0;
  while (index < text.length) {
    while (index < text.length && (SRCSET_SPACE.has(text[index]) || text[index] === ",")) {
      index += 1;
    }
    if (index >= text.length) {
      break;
    }
    const start = index;
    while (index < text.length && !SRCSET_SPACE.has(text[index])) {
      index += 1;
    }
    let end = index;
    while (end > start && text[end - 1] === ",") {
      end -= 1;
    }
    urls.push(text.slice(start, end));
    if (end < index) {
      continue;
    }
    let inParentheses = false;
    while (index < text.length) {
      const character = text[index];
      index += 1;
      if (inParentheses) {
        inParentheses = character !== ")";
      } else if (character === "(") {
        inParentheses = true;
      } else if (character === ",") {
        break;
      }
    }
  }
  return urls;
}

function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Each tag in a run of raw HTML: an element the docs may use keeps its safe
// attributes, and anything else is escaped as text. A comment stays when
// safeComment passes it.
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

// Whether a comment the RAW_TAG regex found is one comment to Vue and a
// browser too. Both end a comment early at `<!-->` or `<!--->`, so the
// markup after that would run, unfiltered. A browser also ends one at
// `--!>`, so that is refused as a precaution. Such a comment is escaped as
// text.
// It is not dropped, because an empty string could join two `{` from the
// text tokens on either side into a `{{`.
function safeComment(comment) {
  const body = comment.slice(4, -3);
  return !body.startsWith(">") && !body.startsWith("->") && !body.includes("--!>");
}

function safeTags(html) {
  return html.replace(RAW_TAG, (tag, name, attributes = "", selfClosing) => {
    if (tag.startsWith("<!--")) {
      return safeComment(tag) ? tag : escapeHtml(tag);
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
      if (!ATTRIBUTES.has(lower) || ((lower === "href" || lower === "src") && !safeUrl(value)) || (lower === "srcset" && !safeSrcset(value))) {
        continue;
      }
      kept.push(quoted === undefined ? ` ${lower}` : ` ${lower}="${value.replace(/"/g, "&quot;")}"`);
    }
    return `<${name.toLowerCase()}${kept.join("")}${selfClosing ? " /" : ""}>`;
  });
}
