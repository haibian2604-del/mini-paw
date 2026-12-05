import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// 合并 4090347 时 index.css 丢过整个工作区壳层布局块（rail/顶栏/页签全裸、网格错位）。
// 这里对壳层布局规则本身做静态断言，防止再次被样式侧改动悄悄删掉。

const css = readFileSync(new URL("../../index.css", import.meta.url), "utf8");

function rule(selector: string) {
  const start = css.indexOf(`${selector} {`);
  const nextBrace = css.indexOf("}", start);
  return start === -1 ? "" : css.slice(start, nextBrace);
}

test("the shell grid matches the App.tsx nodes: rail column + topbar/main in the second column", () => {
  expect(rule(".work-shell")).toContain("grid-template-columns: 66px minmax(0, 1fr)");
  expect(rule(".work-shell")).toContain("grid-template-rows: auto minmax(0, 1fr)");
  expect(rule(".workspace-rail")).toContain("grid-row: 1 / -1");
  expect(rule(".workspace-topbar")).toContain("grid-column: 2");
  expect(rule(".work-surface")).toContain("grid-column: 2");
  expect(rule(".work-surface")).toContain("grid-row: 2");
});

test("the rail keeps its desktop styling and tooltip, not bare links", () => {
  expect(rule(".workspace-rail")).toContain("position: sticky");
  expect(css).toContain(".workspace-rail a { display: grid; place-items: center;");
  expect(css).toContain(".workspace-rail-tooltip {");
  expect(css).toContain(".workspace-brand img { width: 44px; height: 44px;");
});

test("narrow screens move the rail to a horizontal top bar over one column", () => {
  const media = css.slice(css.indexOf("@media (max-width: 1024px)"));
  expect(media).toContain(".work-shell { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr); }");
  expect(media).toContain(".workspace-rail { grid-row: 1;");
  expect(media).toContain(".workspace-topbar { grid-column: 1; grid-row: 2; }");
  expect(media).toContain(".work-surface { grid-column: 1; grid-row: 3; }");
});
