import { expect, test } from "vitest";
import { extractVariables, renderPrompt } from "./variables";

test("extracts unique trimmed variables and replaces repeated placeholders without evaluating values", () => {
  const template = "{{ 目标岗位 }} 与 {{岗位JD}}，{{目标岗位}}，{{}}";
  expect(extractVariables(template)).toEqual(["目标岗位", "岗位JD"]);
  expect(renderPrompt(template, { "目标岗位": "$& {{other}}", "岗位JD": "" }))
    .toBe("$& {{other}} 与 {{岗位JD}}，$& {{other}}，{{}}");
});
