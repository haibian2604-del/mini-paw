import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { LatticeLoader } from "./lattice-loader";

test("shows a single accessible status and decorative orbit cells", () => {
  const html = renderToStaticMarkup(<LatticeLoader label="正在生成计划…" />);
  expect(html).toContain('role="status"');
  expect(html).toContain("正在生成计划…");
  expect(html.match(/data-lattice-cell/g)).toHaveLength(8);
  expect(html).toContain('aria-hidden="true"');
});
