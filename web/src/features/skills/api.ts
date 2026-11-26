export type Skill = {
  id: string;
  name: string;
  description: string;
  body: string;
  created_at: string;
  updated_at: string;
};
export type SkillInput = { name: string; description: string; body: string };
export type SkillPreview = {
  skill: SkillInput;
  warnings: string[];
  // 预览发现同名记录时给出可覆盖的目标；null 表示没有冲突。
  conflict: { id: string; name: string } | null;
};

// 与 server/skills/__init__.py 的 SEED_SKILL_IDS 一致：工作流卡片用它选中初始化 Skill。
export const SEED_SKILL_IDS = {
  acceptance: "00000000-0000-4000-8000-000000000011",
  architecture: "00000000-0000-4000-8000-000000000012",
  resume: "00000000-0000-4000-8000-000000000013",
} as const;

// 跨页交接只传待选 ID，TaskPage 进入后按服务端当前记录确认。
export const TASK_SKILL_KEY = "mini-paw:task-skill";
export const MAX_SKILL_BYTES = 64 * 1024;
export const SKILL_SECRET_NOTICE = "请勿在 Skill 正文中填写密钥或敏感信息，模型可能在输出中复述正文。";
export const SKILL_FILE_TOO_LARGE = "文件超过 64 KiB 上限，请精简后重试。";
export const SKILL_FILE_NOT_UTF8 = "文件不是有效的 UTF-8 文本，请另存为 UTF-8 后重试。";

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? "请求失败，请重试。");
  return payload;
}

function jsonInit(method: string, body: unknown, signal?: AbortSignal): RequestInit {
  return { method, signal, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

export async function listSkills(signal?: AbortSignal): Promise<Skill[]> {
  const page = await readJson<{ items: Skill[] }>("/api/skills", { signal });
  return page.items;
}

export function getSkill(id: string, signal?: AbortSignal): Promise<Skill> {
  return readJson(`/api/skills/${encodeURIComponent(id)}`, { signal });
}

export function createSkill(input: SkillInput): Promise<Skill> {
  return readJson("/api/skills", jsonInit("POST", input));
}

export function updateSkill(id: string, input: SkillInput): Promise<Skill> {
  return readJson(`/api/skills/${encodeURIComponent(id)}`, jsonInit("PUT", input));
}

export function deleteSkill(id: string): Promise<void> {
  return readJson(`/api/skills/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function previewImport(content: string): Promise<SkillPreview> {
  return readJson("/api/skills/import/preview", jsonInit("POST", { content }));
}

export function exportUrl(id: string): string {
  return `/api/skills/${encodeURIComponent(id)}/export`;
}

// 接口按 updated_at 降序、id 并列排序；本地写入后按同一规则重排，乐观更新才与服务端一致。
export function sortSkills(skills: Skill[]): Skill[] {
  return [...skills].sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id));
}

type ImportFile = { size: number; arrayBuffer(): Promise<ArrayBuffer> };

// 导入前在客户端先做上限与编码检查：超限不读文件，非 UTF-8 给出明确提示（服务端仍会再校验一次）。
export async function readSkillFile(file: ImportFile): Promise<string> {
  if (file.size > MAX_SKILL_BYTES) throw new Error(SKILL_FILE_TOO_LARGE);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_SKILL_BYTES) throw new Error(SKILL_FILE_TOO_LARGE);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(SKILL_FILE_NOT_UTF8);
  }
}

// 「在 Agent 中使用」只写待选 ID，TaskPage 进入后向服务端确认当前记录再选中。
export function bringSkillToTask(id: string): void {
  try {
    sessionStorage.setItem(TASK_SKILL_KEY, id);
  } catch { /* storage unavailable */ }
  location.hash = "/task";
}

export function takePendingSkill(storage: Pick<Storage, "getItem" | "removeItem">): string | null {
  const id = storage.getItem(TASK_SKILL_KEY);
  if (id) storage.removeItem(TASK_SKILL_KEY);
  return id || null;
}
