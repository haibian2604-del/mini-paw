// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JobBoard } from "./JobBoard";
import { JobPage } from "./Jobs";
import { formatCareerTime } from "./time";

let host: HTMLDivElement;
let root: Root;
const read = vi.fn<typeof fetch>();
const monday = new Date(2026, 10, 23);
const timestamp = (days: number, hours = 0) => new Date(2026, 10, 23 + days, hours).toISOString();
const baseJob = { url: "", description: "", notes: "" };
const jobs = [
  { ...baseJob, id: "a", company: "甲公司", title: "架构岗", status: "interviewing", resume_label: "跟踪关联 v3", tracked_resume_id: "v3", latest_resume_id: "v2" },
  { ...baseJob, id: "b", company: "乙公司", title: "开发岗", status: "to_apply", tracked_resume_id: "current", tags: ["React"] },
  { ...baseJob, id: "c", company: "丙公司", title: "测试岗", status: "applied" },
  { ...baseJob, id: "d", company: "丁公司", title: "设计岗", status: "offer", latest_resume_id: "unavailable", tracked_resume_id: "current", resume_label: "主简历" },
];
const follow = (job_id: string, due_at: string) => ({ job_id, kind: "follow_up", due_at, completed_at: null });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", read);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 28, 12));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  read.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function reply(items: Record<string, unknown>) {
  read.mockImplementation(async (url) => {
    const result = items[String(url)];
    return result instanceof Response ? result : Response.json({ items: result ?? [] });
  });
}

function metric(label: string) {
  const title = [...host.querySelectorAll("dt")].find((node) => node.textContent === label);
  return title?.nextElementSibling?.textContent;
}

test("displays grouped follow-ups and saved versions using full, unfiltered data", async () => {
  reply({
    "/api/jobs": jobs,
    "/api/resume-versions": [{ id: "current", label: "主简历" }, { id: "v3", label: "跟踪关联 v3" }, { id: "v2", label: "投递快照 v2" }],
    "/api/reminders": [
      follow("a", timestamp(8)),
      follow("a", timestamp(5)),
      follow("a", monday.toISOString()),
      { ...follow("b", timestamp(2)), kind: "interview" },
      { ...follow("b", timestamp(3)), completed_at: timestamp(4) },
      follow("b", timestamp(7)),
      follow("c", timestamp(-1)),
      follow("", timestamp(1)),
      follow("d", "invalid"),
    ],
  });
  await act(async () => root.render(<JobBoard />));

  expect(metric("进行中岗位")).toBe("3");
  expect(metric("面试中")).toBe("1");
  expect(metric("本周待跟进")).toBe("2");
  expect(metric("简历版本")).toBe("3");
  const rows = [...host.querySelectorAll("tbody tr")];
  expect(rows[0].textContent).toContain("最近投递快照投递快照 v2");
  expect(rows[0].textContent).not.toContain("跟踪关联 v3");
  expect(rows[0].textContent).toContain(formatCareerTime(monday.toISOString()));
  expect(rows[1].textContent).toContain("岗位关联主简历");
  expect(rows[1].textContent).toContain(formatCareerTime(timestamp(7)));
  expect(rows[2].textContent).toContain("未关联");
  expect(rows[3].textContent).toContain("最近投递快照版本不可用");
  expect(rows[3].textContent).not.toContain("主简历");

  await act(async () => (rows[1].querySelector("button") as HTMLButtonElement).click());
  expect(host.querySelector('[aria-label="投递详情"]')?.textContent).toContain("乙公司");
  const stage = [...host.querySelectorAll("button")].find((button) => button.textContent?.startsWith("面试中"))!;
  await act(async () => stage.click());
  expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(host.querySelector('[aria-label="投递详情"]')?.textContent).toContain("甲公司");
  expect(read.mock.calls.filter(([url]) => url === "/api/reminders")).toHaveLength(1);
});

test("distinguishes loading, empty and failed data without reporting failed requests as zero", async () => {
  let release!: () => void;
  read.mockImplementation(() => new Promise((resolve) => {
    const previous = release;
    release = () => {
      previous?.();
      resolve(Response.json({ items: [] }));
    };
  }));
  await act(async () => root.render(<JobBoard />));
  for (const label of ["进行中岗位", "面试中", "本周待跟进", "简历版本"]) {
    expect(metric(label)).toBe("读取中…");
  }
  await act(async () => release());
  expect(metric("本周待跟进")).toBe("0");
  expect(metric("简历版本")).toBe("0");

  await act(async () => root.unmount());
  root = createRoot(host);
  reply({
    "/api/jobs": Response.json({}, { status: 503 }),
    "/api/reminders": Response.json({}, { status: 503 }),
    "/api/resume-versions": Response.json({}, { status: 503 }),
  });
  await act(async () => root.render(<JobBoard />));
  for (const label of ["进行中岗位", "面试中", "本周待跟进", "简历版本"]) {
    expect(metric(label)).toBe("读取失败");
  }
});

test("historical applications link to their individual snapshots after the tracked resume changes", async () => {
  const applications = ["v2", "v1"].map((version, index) => ({
    id: version, job_id: "a", resume_version_id: version,
    resume_label: `投递快照 ${version}`, submitted_at: timestamp(2 - index),
    notes: "", file_url: `/api/resume-versions/${version}/file`,
  }));
  reply({
    "/api/jobs/a": Response.json({ ...jobs[0], applications, documents: [], reminders: [] }),
    "/api/resume-versions": [{ id: "v3", label: "跟踪关联 v3" }],
    "/api/resume-versions/v3/preview": Response.json({ text: "跟踪关联 v3", truncated: false }),
  });
  await act(async () => root.render(<JobPage id="a" />));

  const links = [...host.querySelectorAll<HTMLAnchorElement>('a[href$="/file"]')];
  expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["下载 投递快照 v2", "/api/resume-versions/v2/file"],
    ["下载 投递快照 v1", "/api/resume-versions/v1/file"],
  ]);
});
