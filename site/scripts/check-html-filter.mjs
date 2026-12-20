// Compile the docs HTML filter's output through Vue's template compiler, as
// VitePress does for every page. String-level tests in test/docs-site.test.js
// cannot see a disagreement between the filter and Vue's parser (such as
// `<!-->` ending a comment early), so this runs in the docs build job where
// the site dependencies are installed.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMarkdownRenderer } from "vitepress";
import { compile } from "@vue/compiler-dom";
import config from "../.vitepress/config.mjs";
import { safeSrcset, safeUrl } from "../.vitepress/safe-html.mjs";

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docsRoot = path.resolve(siteRoot, "../docs");

const URL_ATTRIBUTES = new Set(["action", "formaction", "href", "poster", "src", "srcset", "xlink:href"]);
const ACTIVE_ELEMENTS = new Set(["iframe", "object", "script", "embed"]);

function inspectAst(root) {
  const problems = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    // NodeTypes.INTERPOLATION: Vue would evaluate the contents as an expression.
    if (node.type === 5) problems.push("interpolation");
    if (node.type === 1) {
      if (ACTIVE_ELEMENTS.has(String(node.tag).toLowerCase())) {
        problems.push(`active element <${node.tag}>`);
      }
      for (const prop of node.props || []) {
        if (prop.type === 6) {
          const name = String(prop.name).toLowerCase();
          const value = prop.value?.content ?? "";
          if (/^on/.test(name)) problems.push(`event attribute ${name}`);
          if (URL_ATTRIBUTES.has(name) && (name === "srcset" ? !safeSrcset(value) : !safeUrl(value))) {
            problems.push(`unsafe URL in ${name}`);
          }
        } else if (prop.type === 7) {
          // Directive node: v-on attaches a listener, v-html injects markup.
          if (prop.name === "on") problems.push("v-on listener");
          if (prop.name === "html") problems.push("v-html directive");
        }
      }
    }
    for (const child of node.children || []) visit(child);
  };
  visit(root);
  return problems;
}

function compileAndCheck(html, label) {
  const { ast, code } = compile(html, { mode: "module", prefixIdentifiers: true });
  const problems = inspectAst(ast);
  if (/_toDisplayString\b/.test(code)) problems.push("interpolation in compiled code");
  if (problems.length > 0) {
    throw new Error(`${label}: unsafe Vue template output: ${[...new Set(problems)].join(", ")}`);
  }
}

// Prove the checks above reject the classes they claim to catch before
// trusting them on the filter output.
const mustReject = [
  ["inline event handler", '<img src="x" onerror="alert(1)">'],
  ["javascript URL", '<a href="javascript:alert(1)">x</a>'],
  ["encoded javascript URL", '<a href="&#106;avascript:alert(1)">x</a>'],
  ["srcset javascript URL", '<img srcset="a.png 1x, javascript:alert(1) 2x">'],
  ["interpolation", "<div>{{ 7 * 7 }}</div>"],
  ["early comment ending", "<!--><img src=x onerror=alert(1)>-->"],
  ["event directive", '<button @click="alert(1)">x</button>'],
  ["v-html directive", '<div v-html="alert(1)"></div>']
];
for (const [label, template] of mustReject) {
  let rejected = false;
  try {
    compileAndCheck(template, label);
  } catch (error) {
    if (error.message.includes("unsafe Vue template output")) rejected = true;
    else throw error;
  }
  if (!rejected) throw new Error(`self-check: ${label} was not rejected`);
}

// The config hook must refuse every script-capable frontmatter family before
// VitePress turns a page into a template (and allow pages without frontmatter).
for (const frontmatter of [
  { head: [["script", {}, "alert(1)"]] },
  { layout: "home" },
  { hero: { name: "<script>alert(1)</script>" } },
  { features: [{ title: "<img src=x onerror=alert(1)>" }] }
]) {
  let rejected = false;
  try {
    config.transformPageData({ frontmatter, relativePath: "hostile.md" });
  } catch (error) {
    if (error.message.includes("frontmatter is not allowed")) rejected = true;
    else throw error;
  }
  if (!rejected) throw new Error(`self-check: frontmatter ${Object.keys(frontmatter)[0]} was not rejected`);
}
config.transformPageData({ frontmatter: {}, relativePath: "safe.md" });

const fixture = `# Hostile fixture

<img src="x" onerror="alert(1)">

<a href="javascript:alert(1)" onclick="alert(1)">javascript link</a>

<a href="&#106;avascript:alert(1)">encoded link</a>

<div>{{ $el.ownerDocument.defaultView.alert(1) }}</div>

Inline {{ 7 * 7 }} and {{ $el.ownerDocument.defaultView.alert(1) }}.

<!--><img src=x onerror=alert(1)>-->

<script>alert(1)</script>
`;

const md = await createMarkdownRenderer(docsRoot, config.markdown, config.base);
const output = md.render(fixture);
compileAndCheck(output, "docs HTML filter fixture");
console.log("docs HTML filter output compiles safely through Vue");
