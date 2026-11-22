import { expect, test } from "vitest";
import { sourceReferences } from "./references";

test("only confirmed references in prose become source links", () => {
  const tree = {
    type: "root", children: [
      { type: "paragraph", children: [{ type: "text", value: "来源 [S2] 和无效 [S4]" }] },
      { type: "code", value: "[S2]" },
      { type: "link", url: "https://example.com", children: [{ type: "text", value: "[S2]" }] },
    ],
  };
  sourceReferences([{ source_id: "S2" }])(tree);
  expect(tree.children[0].children).toEqual([
    { type: "text", value: "来源 " },
    { type: "link", url: "#source-S2", children: [{ type: "text", value: "[S2]" }] },
    { type: "text", value: " 和无效 " },
    { type: "text", value: "[S4]" },
  ]);
  expect(tree.children[1]).toEqual({ type: "code", value: "[S2]" });
  expect(tree.children[2].children).toEqual([{ type: "text", value: "[S2]" }]);
});
