import { expect, test, vi } from "vitest";
import type { Skill, SkillInput, SkillPreview } from "./api";
import { createSkillsFlow, type SkillDeps } from "./skillFlow";

const AT = "2026-01-01T00:00:00+00:00";
const LATER = "2026-01-02T00:00:00+00:00";

function skill(id: string, name = `Skill${id}`, overrides: Partial<Skill> = {}): Skill {
  return { id, name, description: `${name}的用途`, body: `# ${name}\n\n做法`, created_at: AT, updated_at: AT, ...overrides };
}

function preview(overrides: Partial<SkillPreview> = {}): SkillPreview {
  return {
    skill: { name: "简历与 JD 对照", description: "对照岗位要求与简历证据。", body: "## 方法\n\n逐条比对。" },
    warnings: [], conflict: null, ...overrides,
  };
}

function store(initial: Skill[] = []) {
  const items = [...initial];
  let next = initial.length;
  const deps: SkillDeps = {
    listSkills: vi.fn(async () => [...items]),
    createSkill: vi.fn(async (input: SkillInput) => {
      const saved = skill(`s${++next}`, input.name, { ...input, updated_at: LATER });
      items.unshift(saved);
      return saved;
    }),
    updateSkill: vi.fn(async (id: string, input: SkillInput) => {
      const index = items.findIndex((item) => item.id === id);
      if (index < 0) throw new Error("找不到该 Skill");
      const saved = { ...items[index]!, ...input, updated_at: LATER };
      items[index] = saved;
      return saved;
    }),
    deleteSkill: vi.fn(async (id: string) => {
      const index = items.findIndex((item) => item.id === id);
      if (index < 0) throw new Error("找不到该 Skill");
      items.splice(index, 1);
    }),
    previewImport: vi.fn(async () => preview()),
  };
  return { deps, items };
}

const enc = new TextEncoder();
function importFile(text: string, limit?: number) {
  const bytes = enc.encode(text);
  return {
    size: limit ?? bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

test("loading lists the newest-updated skills first and selects the first one", async () => {
  const older = skill("a", "旧 Skill");
  const newer = skill("b", "新 Skill", { updated_at: LATER });
  const { deps } = store([older, newer]);
  const flow = createSkillsFlow(deps, () => {});
  const loading = flow.load();
  expect(flow.view().loading).toBe(true);
  await loading;
  expect(flow.view()).toMatchObject({ loading: false, listError: undefined, selectedId: "b" });
  expect(flow.view().skills.map(({ id }) => id)).toEqual(["b", "a"]);
});

test("a failed list load keeps the cached items, reports the message and retries", async () => {
  const { deps } = store([skill("a", "旧 Skill")]);
  vi.mocked(deps.listSkills).mockRejectedValueOnce(new Error("连接失败"));
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  expect(flow.view()).toMatchObject({ loading: false, listError: "连接失败", skills: [] });
  await flow.load();
  expect(flow.view()).toMatchObject({ listError: undefined, skills: [{ id: "a" }] });
  expect(deps.listSkills).toHaveBeenCalledTimes(2);
});

test("creating trims the fields, selects the saved skill and closes the form", async () => {
  const { deps } = store([skill("a", "旧 Skill")]);
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  flow.openCreate();
  flow.change({ name: " 简历与 JD 对照 ", description: " 对照岗位要求 ", body: "## 方法\n\n逐条比对。" });
  await flow.save();
  expect(deps.createSkill).toHaveBeenCalledWith({ name: "简历与 JD 对照", description: "对照岗位要求", body: "## 方法\n\n逐条比对。" });
  expect(flow.view()).toMatchObject({
    form: undefined, formError: undefined, selectedId: "s2", pending: undefined,
    notice: "已创建 Skill「简历与 JD 对照」。",
  });
  expect(flow.view().skills.map(({ name }) => name)).toEqual(["简历与 JD 对照", "旧 Skill"]);
});

test("a failed save keeps every form value and shows the server message", async () => {
  const { deps } = store([skill("a", "求职顾问")]);
  vi.mocked(deps.createSkill).mockRejectedValueOnce(new Error("Skill 名称已存在。"));
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  flow.openCreate();
  flow.change({ name: "求职顾问", description: "用途", body: "正文" });
  await flow.save();
  expect(flow.view()).toMatchObject({
    form: { name: "求职顾问", description: "用途", body: "正文" },
    formError: "Skill 名称已存在。", pending: undefined,
  });
  expect(flow.view().notice).toBeUndefined();
});

test("blank or oversized fields never reach the API", async () => {
  const { deps } = store();
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  flow.openCreate();
  flow.change({ name: "  ", description: "用途", body: "正文" });
  await flow.save();
  expect(flow.view().formError).toBe("名称需为 1–60 个字符。");
  flow.change({ name: "名称", description: "", body: "正文" });
  await flow.save();
  expect(flow.view().formError).toBe("用途说明需为 1–500 个字符。");
  flow.change({ name: "名称", description: "用途", body: "  \n " });
  await flow.save();
  expect(flow.view().formError).toBe("正文需为 1–12000 个字符且不能为空。");
  flow.change({ name: "名称", description: "用途", body: "x".repeat(12001) });
  await flow.save();
  expect(flow.view().formError).toBe("正文需为 1–12000 个字符且不能为空。");
  expect(deps.createSkill).not.toHaveBeenCalled();
});

test("editing sends a PUT to the record it was opened from", async () => {
  const { deps } = store([skill("a", "旧名称")]);
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  flow.openEdit(flow.view().skills[0]!);
  flow.change({ name: "新名称" });
  await flow.save();
  expect(deps.updateSkill).toHaveBeenCalledWith("a", { name: "新名称", description: "旧名称的用途", body: "# 旧名称\n\n做法" });
  expect(flow.view().skills.map(({ name }) => name)).toEqual(["新名称"]);
  expect(flow.view().notice).toBe("已保存 Skill「新名称」。");
});

test("an edit rejected because another window deleted the record keeps the draft", async () => {
  const { deps } = store([skill("a", "旧名称")]);
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  flow.openEdit(flow.view().skills[0]!);
  vi.mocked(deps.updateSkill).mockRejectedValueOnce(new Error("找不到该 Skill"));
  flow.change({ body: "改过的正文" });
  await flow.save();
  expect(flow.view()).toMatchObject({ form: { id: "a", body: "改过的正文" }, formError: "找不到该 Skill" });
});

test("importing validates the file, then previews the parsed fields and warnings without writing", async () => {
  const { deps } = store([skill("a", "同名 Skill")]);
  vi.mocked(deps.previewImport).mockResolvedValueOnce(preview({
    skill: { ...preview().skill, name: "同名 Skill" },
    warnings: ["已忽略头部中不支持的键「license」。"], conflict: { id: "a", name: "同名 Skill" },
  }));
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  const reading = flow.startImport(importFile("---\nname: 同名 Skill\n---\n正文"));
  expect(flow.view().pending).toBe("validating");
  await reading;
  expect(flow.view()).toMatchObject({
    pending: undefined, warnings: ["已忽略头部中不支持的键「license」。"], conflict: { id: "a", name: "同名 Skill" },
    form: { source: "import", name: "同名 Skill", description: "对照岗位要求与简历证据。", body: "## 方法\n\n逐条比对。" },
  });
  expect(deps.createSkill).not.toHaveBeenCalled();
  expect(deps.updateSkill).not.toHaveBeenCalled();
  // 取消预览不写入任何内容，列表保持原样。
  flow.closeForm();
  expect(flow.view()).toMatchObject({ form: undefined, warnings: [], conflict: null, skills: [{ id: "a" }] });
  expect(deps.createSkill).not.toHaveBeenCalled();
  expect(deps.updateSkill).not.toHaveBeenCalled();
});

test("an import that fails validation writes nothing and reports why", async () => {
  const { deps } = store([skill("a")]);
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  await flow.startImport(importFile("---\nname: 大文件\n---\n正文", 64 * 1024 + 1));
  expect(flow.view().form).toBeUndefined();
  expect(flow.view().error).toBe("文件超过 64 KiB 上限，请精简后重试。");
  await flow.startImport({ size: 1, arrayBuffer: async () => new Uint8Array([0xff]).buffer });
  expect(flow.view().error).toBe("文件不是有效的 UTF-8 文本，请另存为 UTF-8 后重试。");
  vi.mocked(deps.previewImport).mockRejectedValueOnce(new Error("文件开头缺少「---」YAML 头部分隔符。"));
  await flow.startImport(importFile("name: 无头部"));
  expect(flow.view().error).toBe("文件开头缺少「---」YAML 头部分隔符。");
  expect(flow.view().form).toBeUndefined();
  expect(deps.createSkill).not.toHaveBeenCalled();
});

test("a name conflict can be resolved by overwriting the existing record or saving under another name", async () => {
  const { deps } = store([skill("a", "简历与 JD 对照", { body: "旧正文" })]);
  vi.mocked(deps.previewImport).mockResolvedValueOnce(preview({ conflict: { id: "a", name: "简历与 JD 对照" } }));
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  await flow.startImport(importFile("---\nname: 简历与 JD 对照\n---\n新正文"));
  // 另存为同名：先提示改名，不发出请求。
  await flow.save();
  expect(flow.view().formError).toBe("另存需要填写不同的名称，或选择覆盖同名 Skill。");
  expect(deps.createSkill).not.toHaveBeenCalled();
  // 覆盖：PUT 到冲突记录。
  await flow.save(true);
  expect(deps.updateSkill).toHaveBeenCalledWith("a", { name: "简历与 JD 对照", description: "对照岗位要求与简历证据。", body: "## 方法\n\n逐条比对。" });
  expect(flow.view()).toMatchObject({ form: undefined, selectedId: "a", notice: "已保存 Skill「简历与 JD 对照」。" });
});

test("a name taken after the preview hands overwriting back instead of a dead end", async () => {
  // 预览时没有同名记录；保存前另一个窗口建了同名 Skill，服务端返回 409。
  const { deps } = store([skill("a", "简历与 JD 对照", { body: "旧正文" })]);
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  await flow.startImport(importFile("---\nname: 简历与 JD 对照\n---\n新正文"));
  expect(flow.view().conflict).toBeNull();
  vi.mocked(deps.createSkill).mockRejectedValueOnce(new Error("Skill 名称已存在。"));
  await flow.save();
  // 保留表单与服务端文案，同时重新查出同名记录，让「覆盖同名 Skill」重新可用。
  expect(flow.view()).toMatchObject({
    formError: "Skill 名称已存在。", conflict: { id: "a", name: "简历与 JD 对照" },
  });
  await flow.save(true);
  expect(deps.updateSkill).toHaveBeenCalledWith("a", {
    name: "简历与 JD 对照", description: "对照岗位要求与简历证据。", body: "## 方法\n\n逐条比对。",
  });
});

test("another name saves a new record and keeps the conflicting one untouched", async () => {
  const { deps, items } = store([skill("a", "简历与 JD 对照", { body: "旧正文" })]);
  vi.mocked(deps.previewImport).mockResolvedValueOnce(preview({ conflict: { id: "a", name: "简历与 JD 对照" } }));
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  await flow.startImport(importFile("---\nname: 简历与 JD 对照\n---\n新正文"));
  flow.change({ name: "简历与 JD 对照（导入）" });
  await flow.save();
  expect(deps.createSkill).toHaveBeenCalledWith({ name: "简历与 JD 对照（导入）", description: "对照岗位要求与简历证据。", body: "## 方法\n\n逐条比对。" });
  expect(items.map(({ name }) => name)).toEqual(["简历与 JD 对照（导入）", "简历与 JD 对照"]);
  expect(deps.updateSkill).not.toHaveBeenCalled();
});

test("deleting drops the record and moves the selection; a failure keeps both and announces it", async () => {
  const { deps } = store([skill("a", "A"), skill("b", "B")]);
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  const deleting = flow.remove("b");
  expect(flow.view().pending).toBe("deleting");
  await deleting;
  expect(flow.view()).toMatchObject({ pending: undefined, selectedId: "a", notice: "已删除 Skill「B」。" });
  expect(flow.view().skills.map(({ id }) => id)).toEqual(["a"]);
  vi.mocked(deps.deleteSkill).mockRejectedValueOnce(new Error("找不到该 Skill"));
  await flow.remove("a");
  expect(flow.view()).toMatchObject({ pending: undefined, selectedId: "a", error: "找不到该 Skill" });
  expect(flow.view().skills.map(({ id }) => id)).toEqual(["a"]);
});

test("the detail of the selected skill comes from the loaded list", async () => {
  const { deps } = store([skill("a", "A"), skill("b", "B")]);
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  flow.select("b");
  expect(flow.view().detail).toMatchObject({ id: "b", name: "B", body: "# B\n\n做法" });
  expect(flow.view().detail?.body).toContain("做法");
});

test("overwriting is only allowed while the name still matches the conflicting record", async () => {
  const { deps } = store([skill("a", "简历与 JD 对照", { body: "旧正文" })]);
  vi.mocked(deps.previewImport).mockResolvedValueOnce(preview({ conflict: { id: "a", name: "简历与 JD 对照" } }));
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  await flow.startImport(importFile("---\nname: 简历与 JD 对照\n---\n新正文"));
  flow.change({ name: "简历与 JD 对照（导入）" });
  // 改过名字后「覆盖」不再指向冲突记录：另存为新记录，绝不 PUT 到别人的 ID 上。
  await flow.save(true);
  expect(deps.updateSkill).not.toHaveBeenCalled();
  expect(deps.createSkill).toHaveBeenCalledWith({
    name: "简历与 JD 对照（导入）", description: "对照岗位要求与简历证据。", body: "## 方法\n\n逐条比对。",
  });
});

test("a later failure clears the older notice and a later success clears the older error", async () => {
  const { deps } = store([skill("a", "A")]);
  const flow = createSkillsFlow(deps, () => {});
  await flow.load();
  flow.openEdit(flow.view().skills[0]!);
  await flow.save();
  expect(flow.view().notice).toBe("已保存 Skill「A」。");
  vi.mocked(deps.deleteSkill).mockRejectedValueOnce(new Error("找不到该 Skill"));
  await flow.remove("a");
  // 旧的成功消息不能留在失败提示旁边，否则读屏器会把过期消息再念一遍。
  expect(flow.view()).toMatchObject({ notice: undefined, error: "找不到该 Skill" });
  flow.select("a");
  flow.openCreate();
  flow.change({ name: "B", description: "用途", body: "正文" });
  await flow.save();
  expect(flow.view()).toMatchObject({ error: undefined, notice: "已创建 Skill「B」。" });
  // 导入失败同理：清掉上一次的成功消息。
  await flow.startImport(importFile("x", 64 * 1024 + 1));
  expect(flow.view()).toMatchObject({ notice: undefined, error: "文件超过 64 KiB 上限，请精简后重试。" });
});
