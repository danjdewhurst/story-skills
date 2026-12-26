// Inspect Vue's decoded attributes and expressions before compilation folds
// text nodes or rewrites directives. Never execute the generated code.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { compile, NodeTypes, parse } from "@vue/compiler-dom";
import { createMarkdownRenderer } from "vitepress";
import config from "./.vitepress/config.mjs";

function inspect(node) {
  assert.notEqual(node.type, NodeTypes.INTERPOLATION, "Vue interpolation");
  for (const prop of node.props ?? []) {
    assert.equal(prop.type, NodeTypes.ATTRIBUTE, "Vue directive");
    assert.doesNotMatch(prop.name, /^on/i, "event handler");
    if (/^(href|src|srcset)$/i.test(prop.name)) {
      assert.doesNotMatch(prop.value?.content.replace(/[\t\r\n]/g, "") ?? "", /javascript:/i, "script URL");
    }
  }
  for (const child of node.children ?? []) inspect(child);
}

assert.throws(() => inspect(parse('<img onerror="bad()">')), /event handler/);
assert.throws(() => inspect(parse('<a href="&#106;avascript:bad()">link</a>')), /script URL/);
assert.throws(() => inspect(parse("{{ 7 * 7 }}")), /Vue interpolation/);

const fixture = `<div>
<img src="safe.png" onerror="bad()">
<a href="&#106;avascript:bad()" @click="bad()">link</a>
{{ 7 * 7 }}
<!--><img src=x onerror=bad()>-->
</div>

Inline <a href="javascript:bad()" onclick="bad()">link</a> and {{ 7 * 7 }}.`;

const md = await createMarkdownRenderer(fileURLToPath(new URL("../docs/", import.meta.url)), config.markdown, config.base);
for (const key of ["head", "layout", "hero", "features", "prev", "next", "description", "dir"]) {
  assert.throws(() => md.render(`---\n${key}: []\n---\nPage`), /frontmatter is not allowed/);
}
assert.throws(() => md.render("\uFEFF---\r\ntitle: Guide\r\n---"), /frontmatter is not allowed/);
assert.throws(() => md.render("---js\n{}\n---"), /frontmatter is not allowed/);
assert.match(md.render("----"), /<hr/);

const html = md.render(fixture);
assert.match(html, /<img src="safe.png">/);
const ast = parse(html);
inspect(ast);
compile(ast, { mode: "module" });
