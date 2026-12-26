// The documentation website. Its pages are the markdown files in ../docs,
// read as they are: the same files render on GitHub and ship in the npm
// package, so nothing here may need a change to them. The rules below make
// plain GitHub markdown build and behave in VitePress, which compiles each
// page as a Vue template, and keep the page as inert as GitHub shows it:
// raw HTML keeps only safe elements and attributes, and no text or
// attribute is read as Vue.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";
import { safeHtml } from "./safe-html.mjs";

const REPO = "https://github.com/danjdewhurst/story-skills";
const siteRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const docsRoot = path.resolve(siteRoot, "../docs");
const repoRoot = path.resolve(siteRoot, "..");

// A link or image path that leaves docs/ (`../examples/the-last-ember/`,
// `../CHANGELOG.md`) points at the file on GitHub instead, and a link to
// the docs index (README.md) points at the home page it becomes.
function siteUrl(href, page) {
  if (!href || /^[a-z][a-z0-9+.-]*:|^#|^\//i.test(href)) {
    return null;
  }
  const hashAt = href.indexOf("#");
  const target = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : href.slice(hashAt);
  let resolved;
  try {
    resolved = path.resolve(path.dirname(page), decodeURI(target));
  } catch {
    return null;
  }
  if (resolved === docsRoot || resolved.startsWith(docsRoot + path.sep)) {
    return path.relative(docsRoot, resolved) === "README.md" ? `./index.md${hash}` : null;
  }
  const fromRepo = path.relative(repoRoot, resolved).split(path.sep).join("/");
  // A path outside the repository, such as an example of a link between
  // two story projects, has no file on GitHub to point at.
  if (fromRepo === ".." || fromRepo.startsWith("../")) {
    return null;
  }
  const folder = target.endsWith("/") || fs.statSync(resolved, { throwIfNoEntry: false })?.isDirectory() === true;
  const encoded = encodeURI(fromRepo);
  return `${REPO}/${folder ? "tree" : "blob"}/main/${encoded}${folder && encoded !== "" ? "/" : ""}${hash}`;
}

// GitHub's heading ids, so the docs' own anchors (`#1-download-the-skills`,
// `#defaults-and-severity-from-storymd`) work on the site: lower case,
// punctuation and symbols dropped except `-` and `_`, and each space a `-`.
// The anchor plugin adds `-1`, `-2` to a repeated id, as GitHub does.
function githubSlug(text) {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replace(/ /g, "-");
}

function githubMarkdown(md) {
  // Page metadata can supply raw HTML outside the Markdown renderer.
  // Refuse gray-matter's opening delimiter before it selects a parser.
  const render = md.render.bind(md);
  md.render = (source, env) => {
    if (/^\uFEFF?---(?!-)/.test(source)) {
      throw new Error(`${env?.relativePath ?? "Docs page"}: frontmatter is not allowed`);
    }
    return render(source, env);
  };

  // Inline code is printed as written, so `${{ inputs.name }}` is not a
  // Vue interpolation.
  const code = md.renderer.rules.code_inline;
  md.renderer.rules.code_inline = (tokens, index, options, env, self) => code(tokens, index, options, env, self).replace(/^<code/, "<code v-pre");

  // `{{` in prose is text too.
  const text = md.renderer.rules.text;
  md.renderer.rules.text = (tokens, index, options, env, self) => text(tokens, index, options, env, self).replace(/\{\{/g, "&#123;&#123;");

  // Raw HTML keeps only safe elements and attributes.
  md.renderer.rules.html_inline = (tokens, index) => safeHtml(tokens[index].content);
  md.renderer.rules.html_block = (tokens, index) => safeHtml(tokens[index].content);

  // Links and images that leave docs/ go to GitHub.
  md.core.ruler.push("site-links", (state) => {
    const page = state.env.realPath ?? state.env.path ?? path.join(docsRoot, state.env.relativePath ?? "");
    for (const block of state.tokens) {
      for (const token of block.children ?? []) {
        const attribute = token.type === "link_open" ? "href" : token.type === "image" ? "src" : null;
        if (attribute === null) {
          continue;
        }
        const url = siteUrl(token.attrGet(attribute), page);
        if (url !== null) {
          token.attrSet(attribute, attribute === "src" ? url.replace(`${REPO}/blob/`, `${REPO}/raw/`) : url);
        }
      }
    }
  });
}

// The sidebar, in the order of the docs index. test/docs-site.test.js
// checks that it names every page in docs/ and no other.
const guides = [
  { text: "Writers: start here", link: "/writers-start-here" },
  { text: "Getting started", link: "/getting-started" },
  { text: "Core concepts", link: "/concepts" },
  { text: "Writing workflows", link: "/writing-workflows" },
  { text: "Continuity and analysis", link: "/continuity" },
  { text: "Writing in other languages", link: "/languages" },
  { text: "Series", link: "/series" },
  { text: "Import, export, and builds", link: "/manuscripts" },
  { text: "Editor integration", link: "/editors" },
  { text: "Automation and CI", link: "/automation" }
];

const reference = [
  { text: "Skills catalogue", link: "/skills" },
  { text: "CLI reference", link: "/cli-reference" },
  { text: "Project format reference", link: "/project-format" }
];

export default withMermaid(defineConfig({
  title: "Story Skills",
  description: "Write fiction in Markdown and catch continuity errors across chapters with Story Skills and the story CLI.",
  lang: "en",
  base: process.env.DOCS_BASE ?? "/story-skills/",
  srcDir: "../docs",
  rewrites: { "README.md": "index.md" },
  cleanUrls: true,
  lastUpdated: true,
  head: [
    ["link", { rel: "icon", href: "https://raw.githubusercontent.com/danjdewhurst/story-skills/main/assets/logo.png" }],
    ["meta", { property: "og:image", content: "https://raw.githubusercontent.com/danjdewhurst/story-skills/main/assets/social-preview.png" }]
  ],
  markdown: {
    anchor: { slugify: githubSlug },
    // markdown-it-attrs would read `{onerror="..."}` after an image, link,
    // or heading as attributes that no filter checks. GitHub shows the
    // braces as text, so the site does too.
    attrs: { disable: true },
    config: githubMarkdown
  },
  // A diagram's links and labels cannot run script.
  mermaid: { securityLevel: "strict" },
  // The pages live outside this folder, so the modules a compiled page
  // imports resolve from this folder's node_modules.
  vite: {
    build: { reportCompressedSize: false },
    resolve: {
      alias: {
        // Use plain ESM for Vite's dev import analysis. Rollup can read
        // the smaller pre-minified chunks directly for production builds.
        mermaid: path.join(siteRoot, "node_modules/mermaid/dist",
          process.env.NODE_ENV === "production" ? "mermaid.esm.min.mjs" : "mermaid.esm.mjs"),
        vue: path.join(siteRoot, "node_modules/vue")
      }
    }
  },
  themeConfig: {
    nav: [
      { text: "Getting started", link: "/getting-started" },
      { text: "CLI reference", link: "/cli-reference" },
      { text: "Project format", link: "/project-format" },
      { text: "Changelog", link: `${REPO}/blob/main/CHANGELOG.md` }
    ],
    sidebar: [
      { text: "Overview", items: [{ text: "Documentation home", link: "/" }] },
      { text: "Guides", items: guides },
      { text: "Reference", items: reference },
      { text: "For contributors", items: [{ text: "Development guide", link: "/development" }] }
    ],
    outline: { level: [2, 3] },
    search: { provider: "local" },
    socialLinks: [
      { icon: "github", link: REPO },
      { icon: "npm", link: "https://www.npmjs.com/package/story-skills" }
    ],
    editLink: {
      pattern: `${REPO}/edit/main/docs/:path`,
      text: "Edit this page on GitHub"
    },
    footer: {
      message: "Released under the MIT License.",
      copyright: "Story Skills"
    }
  }
}));
