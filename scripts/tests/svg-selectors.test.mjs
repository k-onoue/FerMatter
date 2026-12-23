import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const requireFromSite = createRequire(
  new URL("../../site/package.json", import.meta.url),
);

test("site SVG optimization preserves selector matching with the security overrides", () => {
  // SVGO's CommonJS entry point loads the ESM builds of css-select and css-what.
  const { optimize } = requireFromSite("svgo");
  const source = `<svg xmlns="http://www.w3.org/2000/svg">
    <style>g#plot > rect.point:not([data-skip]) { fill: red; stroke: blue; }</style>
    <g id="plot">
      <rect id="selected" class="point" width="1" height="1"/>
      <rect id="skipped" class="point" data-skip="true" width="1" height="1"/>
    </g>
  </svg>`;
  const { data } = optimize(source, {
    plugins: ["inlineStyles", "convertStyleToAttrs"],
  });
  const selected = data.match(/<rect\b[^>]*id="selected"[^>]*>/)?.[0];
  const skipped = data.match(/<rect\b[^>]*id="skipped"[^>]*>/)?.[0];
  assert.ok(selected);
  assert.ok(skipped);
  assert.match(selected, /fill="red"/);
  assert.match(selected, /stroke="blue"/);
  assert.doesNotMatch(skipped, /(?:fill|stroke)=/);
  assert.doesNotMatch(data, /<style\b/);
});
