import { expect, test } from "vitest";
import { handoffTarget, type Handoff } from "./handoff";

test("handoffTarget returns the full target hash, including the document query", () => {
  const targets: [Handoff, string][] = [
    [{ kind: "composer", mode: "chat", goal: "", sources: [] }, "/chat"],
    [{ kind: "composer", mode: "agent", goal: "", sources: [] }, "/task"],
    [{ kind: "chat", sessionId: "s1" }, "/chat"],
    [{ kind: "task", taskId: "t1" }, "/task"],
    [{ kind: "document", name: "访谈纪要.pdf" }, `/documents?doc=${encodeURIComponent("访谈纪要.pdf")}`],
  ];
  expect(targets.map(([handoff, target]) => [handoffTarget(handoff), target] as const)
    .every(([actual, target]) => actual === target)).toBe(true);
});
