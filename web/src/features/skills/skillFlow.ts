import { readSkillFile, sortSkills } from "./api";
import type { Skill, SkillInput, SkillPreview } from "./api";

export type SkillDeps = {
  listSkills(): Promise<Skill[]>;
  createSkill(input: SkillInput): Promise<Skill>;
  updateSkill(id: string, input: SkillInput): Promise<Skill>;
  deleteSkill(id: string): Promise<void>;
  previewImport(content: string): Promise<SkillPreview>;
};

// source 决定弹窗标题与导入提示；id 有值表示编辑或用户确认的覆盖。
export type SkillForm = SkillInput & { id?: string; source: "create" | "import" | "edit" };
export type SkillPending = "validating" | "saving" | "deleting";

export type SkillView = {
  skills: Skill[];
  loading: boolean;
  listError?: string;
  selectedId: string;
  detail?: Skill;
  notice?: string;
  error?: string;
  form?: SkillForm;
  formError?: string;
  warnings: string[];
  conflict?: { id: string; name: string } | null;
  pending?: SkillPending;
};

const NAME_ERROR = "名称需为 1–60 个字符。";
const DESCRIPTION_ERROR = "用途说明需为 1–500 个字符。";
const BODY_ERROR = "正文需为 1–12000 个字符且不能为空。";
const CONFLICT_ERROR = "另存需要填写不同的名称，或选择覆盖同名 Skill。";

function message(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

export function createSkillsFlow(deps: SkillDeps, notify: () => void) {
  let skills: Skill[] = [];
  let loading = true;
  let listError: string | undefined;
  let selectedId = "";
  let notice: string | undefined;
  let error: string | undefined;
  let form: SkillForm | undefined;
  let formError: string | undefined;
  let warnings: string[] = [];
  let conflict: { id: string; name: string } | null = null;
  let pending: SkillPending | undefined;

  function view(): SkillView {
    return {
      skills, loading, listError, selectedId, notice, error, form, formError, warnings,
      conflict, pending, detail: skills.find((skill) => skill.id === selectedId),
    };
  }

  async function load() {
    loading = true;
    notify();
    try {
      skills = sortSkills(await deps.listSkills());
      listError = undefined;
      if (!skills.some((skill) => skill.id === selectedId)) selectedId = skills[0]?.id ?? "";
    } catch (err) {
      // 保留已读到的列表，只用提示让用户重试；清空会让正在看的正文凭空消失。
      listError = message(err, "无法读取 Skill 列表。");
    } finally {
      loading = false;
      notify();
    }
  }

  function select(id: string) {
    selectedId = id;
    notify();
  }

  function openCreate() {
    form = { source: "create", name: "", description: "", body: "" };
    formError = undefined;
    warnings = [];
    conflict = null;
    notify();
  }

  function openEdit(skill: Skill) {
    form = { id: skill.id, source: "edit", name: skill.name, description: skill.description, body: skill.body };
    formError = undefined;
    warnings = [];
    conflict = null;
    notify();
  }

  function change(patch: Partial<SkillForm>) {
    if (!form) return;
    form = { ...form, ...patch };
    notify();
  }

  function closeForm() {
    form = undefined;
    formError = undefined;
    warnings = [];
    conflict = null;
    notify();
  }

  // 导入先读文件再预览；校验失败不写任何内容，也不打开表单。
  async function startImport(file: { size: number; arrayBuffer(): Promise<ArrayBuffer> }) {
    if (pending) return;
    pending = "validating";
    error = undefined;
    notice = undefined;
    formError = undefined;
    notify();
    try {
      const content = await readSkillFile(file);
      const preview = await deps.previewImport(content);
      form = { ...preview.skill, source: "import" };
      warnings = preview.warnings;
      conflict = preview.conflict;
      formError = undefined;
    } catch (err) {
      error = message(err, "导入失败，请重试。");
    } finally {
      pending = undefined;
      notify();
    }
  }

  async function save(overwrite = false) {
    // 弹窗在保存途中被关掉会清空 form：先拍快照，保存结果不依赖表单是否还开着。
    const draft = form;
    if (!draft || pending) return;
    const input: SkillInput = {
      name: draft.name.trim(),
      description: draft.description.trim(),
      body: draft.body.replace(/\r\n/g, "\n"),
    };
    const invalid = !input.name || input.name.length > 60 ? NAME_ERROR
      : !input.description || input.description.length > 500 ? DESCRIPTION_ERROR
      : !input.body.trim() || input.body.length > 12000 ? BODY_ERROR
      : "";
    if (invalid) { formError = invalid; notify(); return; }
    // 另存为同名会被服务端 409 拒绝：先说清楚要么改名、要么明确覆盖。
    if (!overwrite && !draft.id && conflict && input.name === conflict.name) {
      formError = CONFLICT_ERROR;
      notify();
      return;
    }
    // 覆盖只对未改名的冲突记录生效；改过名就是另存，绝不 PUT 到别人的 ID 上。
    const target = draft.id ?? (overwrite && conflict?.name === input.name ? conflict.id : undefined);
    pending = "saving";
    formError = undefined;
    notify();
    try {
      const saved = target ? await deps.updateSkill(target, input) : await deps.createSkill(input);
      skills = sortSkills([saved, ...skills.filter((skill) => skill.id !== saved.id)]);
      selectedId = saved.id;
      form = undefined;
      warnings = [];
      conflict = null;
      notice = target ? `已保存 Skill「${saved.name}」。` : `已创建 Skill「${saved.name}」。`;
      error = undefined;
    } catch (err) {
      // 失败时保留已填写的内容，只提示服务端消息（含 409 重名）。
      formError = message(err, "保存失败，请重试。");
      notice = undefined;
      // 预览之后才被别的窗口占用了同名：重新查一次同名记录，把「覆盖」按钮还回来，而不是死胡同。
      if (!draft.id) {
        try {
          const existing = (await deps.listSkills()).find((skill) => skill.name === input.name);
          if (existing) conflict = { id: existing.id, name: existing.name };
        } catch { /* 列表读取失败时保留服务端原始错误 */ }
      }
    } finally {
      pending = undefined;
      notify();
    }
  }

  async function remove(id: string) {
    if (pending) return;
    pending = "deleting";
    error = undefined;
    notice = undefined;
    notify();
    try {
      await deps.deleteSkill(id);
      const removed = skills.find((skill) => skill.id === id);
      skills = skills.filter((skill) => skill.id !== id);
      if (selectedId === id) selectedId = skills[0]?.id ?? "";
      notice = `已删除 Skill「${removed?.name ?? ""}」。`;
    } catch (err) {
      error = message(err, "删除失败，请重试。");
    } finally {
      pending = undefined;
      notify();
    }
  }

  return { view, load, select, openCreate, openEdit, change, closeForm, startImport, save, remove };
}
