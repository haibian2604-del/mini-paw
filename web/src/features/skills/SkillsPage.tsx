import { Download, Pencil, Plus, Send, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SafeMarkdown } from "@/features/tasks/TaskPage";
import { exampleSkills } from "@/features/workspace/examples";
import * as api from "./api";
import type { Skill } from "./api";
import { SkillDialog } from "./SkillDialog";
import { createSkillsFlow, type SkillForm, type SkillView } from "./skillFlow";

export type SkillActions = {
  select: (id: string) => void;
  create: () => void;
  edit: (skill: Skill) => void;
  import: (file: { size: number; arrayBuffer(): Promise<ArrayBuffer> }) => void;
  change: (patch: Partial<SkillForm>) => void;
  save: (overwrite?: boolean) => void;
  cancel: () => void;
  remove: (id: string) => Promise<void>;
  retry: () => void;
  sendToAgent: (id: string) => void;
};

export function SkillsView({ view, actions, preview }: { view: SkillView; actions?: SkillActions; preview: boolean }) {
  const [showDetail, setShowDetail] = useState(false);
  const listHeading = useRef<HTMLSpanElement>(null);
  const [pendingDelete, setPendingDelete] = useState<Skill>();
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [packageFiles, setPackageFiles] = useState<string[]>([]);
  const [packageError, setPackageError] = useState("");
  const [packageBusy, setPackageBusy] = useState(false);
  useEffect(() => {
    if (!detailId || preview) { setPackageFiles([]); return; }
    setPackageFiles([]);
    const controller = new AbortController();
    fetch(`/api/skills/${encodeURIComponent(detailId)}/files`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : Promise.reject())
      .then((data) => setPackageFiles(data.files))
      .catch(() => { if (!controller.signal.aborted) setPackageFiles([]); });
    return () => controller.abort();
  }, [view.detail?.id, preview]);
  async function importFolder(files: FileList | null) {
    if (!files?.length || packageBusy) return;
    setPackageBusy(true);
    setPackageError("");
    try {
      const list = Array.from(files);
      if (list.length > 500 || list.reduce((sum, file) => sum + file.size, 0) > 10 * 1024 * 1024)
        throw new Error("Skill 最多包含 500 个文件，总大小不超过 10 MiB。");
      const entries = await Promise.all(list.map(async (file) => {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        for (let offset = 0; offset < bytes.length; offset += 8192)
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
        return { path: file.webkitRelativePath.split("/").slice(1).join("/"), content: btoa(binary) };
      }));
      const response = await fetch("/api/skills/import/package", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: entries }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? result.detail ?? "导入失败。");
      actions?.retry();
    } catch (error) {
      setPackageError(error instanceof Error ? error.message : "导入失败。");
    } finally {
      setPackageBusy(false);
    }
  }
  const detailId = view.detail?.id;
  const disabled = !actions || Boolean(view.pending);
  const detail = view.detail;
  return (
    <div className="space-y-4">
      <header className="prompt-header">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">Skills / 工作流</h1>
          <p className="mt-1 text-sm text-muted-foreground">保存任务方法与交付要求；在 Agent 中选用后，正文随计划请求发送。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input ref={fileInput} type="file" accept=".md,text/markdown" aria-label="选择 SKILL.md 文件"
            className="sr-only" disabled={disabled}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) actions?.import(file);
            }} />
          <input ref={folderInput} type="file" aria-label="选择 Skill 文件夹"
            className="sr-only" disabled={disabled || packageBusy}
            {...{ webkitdirectory: "" }}
            onChange={(event) => { void importFolder(event.target.files); event.target.value = ""; }} />
          <Button variant="outline" disabled={disabled || packageBusy} onClick={() => folderInput.current?.click()}>
            <Upload aria-hidden="true" />{packageBusy ? "导入中…" : "导入 Skill 文件夹"}
          </Button>
          <Button variant="outline" disabled={disabled} onClick={() => fileInput.current?.click()}>
            <Upload aria-hidden="true" />导入 SKILL.md
          </Button>
          <Button disabled={disabled} onClick={() => actions?.create()}><Plus aria-hidden="true" />新建 Skill</Button>
        </div>
      </header>
      {view.pending === "validating" && <p role="status" className="text-sm text-muted-foreground">正在校验文件…</p>}
      {packageError && <p role="alert" className="text-sm text-destructive">{packageError}</p>}
      {view.error && <p role="alert" className="text-sm text-destructive">{view.error}</p>}
      {view.notice && <p role="status" className="text-sm text-muted-foreground">{view.notice}</p>}
      {view.listError && (
        <p role="alert" className="text-sm text-destructive">无法读取 Skill 列表。{view.listError}
          {actions && <Button variant="ghost" size="sm" onClick={actions.retry}>重试</Button>}
        </p>
      )}
      {view.loading && !view.skills.length ? <p role="status">正在读取 Skill…</p> : (
        <div className="grid items-start gap-4 min-[960px]:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
          <section className={`work-pane space-y-2 ${showDetail ? "max-[959px]:hidden" : ""}`} aria-label="Skill 列表">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span ref={listHeading} tabIndex={-1}>Skill 库</span><span className="tabular-nums">{view.skills.length} 个</span>
            </div>
            <ul className="space-y-2" aria-label="Skill">
              {view.skills.map((skill) => {
                const active = skill.id === view.selectedId;
                return (
                  <li key={skill.id}>
                    <button type="button" aria-current={active ? "true" : undefined}
                      className={`block min-h-11 w-full rounded-lg border p-3 text-left transition-colors ${active ? "border-primary bg-muted" : "bg-white hover:bg-accent/40"}`}
                      onClick={() => { setShowDetail(true); actions?.select(skill.id); }}>
                      <span className="block font-medium wrap-anywhere">{skill.name}</span>
                      <span className="mt-1 block text-sm text-muted-foreground wrap-anywhere">{skill.description}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {!view.loading && !view.listError && !view.skills.length && (
              <p className="py-6 text-center text-sm text-muted-foreground">还没有 Skill，先新建或导入一个 SKILL.md。</p>
            )}
          </section>
          <section className={`work-pane space-y-3 ${showDetail ? "" : "max-[959px]:hidden"}`} aria-label="Skill 详情">
            {showDetail && <Button variant="outline" className="min-h-11 min-[960px]:hidden" onClick={() => {
              setShowDetail(false);
              requestAnimationFrame(() => listHeading.current?.focus());
            }}>返回 Skill 列表</Button>}
            {detail ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <h2 className="pane-title wrap-anywhere">{detail.name}</h2>
                    <p className="text-sm text-muted-foreground wrap-anywhere">{detail.description}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={disabled || preview} onClick={() => actions?.sendToAgent(detail.id)}>
                      <Send aria-hidden="true" />在 Agent 中使用
                    </Button>
                    {/* 预览模式零请求：示例 Skill 不会真的去下载。 */}
                    {!preview && <a className={buttonVariants({ variant: "outline", size: "sm" })}
                      href={`/api/skills/${encodeURIComponent(detail.id)}/package`} download="skill.zip">
                      <Download aria-hidden="true" />导出完整 Skill
                    </a>}
                    {preview
                      ? <Button size="sm" variant="outline" disabled><Download aria-hidden="true" />导出 SKILL.md</Button>
                      : <a className={buttonVariants({ variant: "outline", size: "sm" })} href={api.exportUrl(detail.id)} download="SKILL.md">
                        <Download aria-hidden="true" />导出 SKILL.md
                      </a>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1 border-y py-1.5">
                  <Button size="sm" variant="ghost" aria-label={`编辑 Skill：${detail.name}`} disabled={disabled}
                    onClick={() => actions?.edit(detail)}><Pencil aria-hidden="true" />编辑</Button>
                  <Button size="sm" variant="ghost" aria-label={`删除 Skill：${detail.name}`} aria-haspopup="dialog" disabled={disabled}
                    onClick={() => setPendingDelete(detail)}><Trash2 aria-hidden="true" />删除</Button>
                  <time className="ml-auto text-xs text-muted-foreground" dateTime={detail.updated_at}>
                    更新于 {new Date(detail.updated_at).toLocaleDateString("zh-CN")}
                  </time>
                </div>
                <SafeMarkdown text={detail.body} />
                {packageFiles.length > 0 && <div className="space-y-1">
                  <h3 className="text-sm font-medium">附带文件</h3>
                  <ul className="text-xs text-muted-foreground">{packageFiles.map((path) => <li key={path} className="break-all">{path}</li>)}</ul>
                </div>}
                <p className="text-xs text-muted-foreground">脚本及附件保存在本机。Agent 请求使用 Skill 正文。</p>
              </>
            ) : <p className="py-8 text-center text-sm text-muted-foreground">选择一个 Skill 查看正文。</p>}
          </section>
        </div>
      )}
      {actions && <SkillDialog view={view} actions={actions} />}
      {pendingDelete && (
        <Dialog open onOpenChange={(open) => { if (!open && !view.pending) setPendingDelete(undefined); }}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>删除 Skill「{pendingDelete.name}」？</DialogTitle>
              <DialogDescription>删除后无法恢复；已生成的任务仍沿用创建时的 Skill 快照。</DialogDescription>
            </DialogHeader>
            <SkillDeleteActions view={view} cancel={() => setPendingDelete(undefined)}
              remove={() => { void actions?.remove(pendingDelete.id).finally(() => setPendingDelete(undefined)); }} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

// 删除确认框的按钮单独拆出：Dialog 的 portal 在 SSR 下不渲染内容，静态断言直接测这部分。
export function SkillDeleteActions({ view, cancel, remove }: {
  view: SkillView; cancel: () => void; remove: () => void;
}) {
  // 删除在途中锁住整个确认框：按钮显示进度，双击不会发出第二个 DELETE。
  const busy = view.pending === "deleting";
  return (
    <DialogFooter>
      <Button variant="outline" disabled={busy} onClick={cancel}>取消</Button>
      <Button variant="destructive" disabled={busy} onClick={remove}>{busy ? "正在删除…" : "删除"}</Button>
    </DialogFooter>
  );
}

const previewView: SkillView = {
  skills: exampleSkills, loading: false, selectedId: exampleSkills[0]?.id ?? "", detail: exampleSkills[0], warnings: [],
};

export function SkillsPage({ preview }: { preview: boolean }) {
  const [, force] = useReducer((count: number) => count + 1, 0);
  const flow = useMemo(() => preview ? null : createSkillsFlow({
    listSkills: api.listSkills,
    createSkill: api.createSkill,
    updateSkill: api.updateSkill,
    deleteSkill: api.deleteSkill,
    previewImport: api.previewImport,
  }, force), [preview]);
  useEffect(() => { if (!flow) return; void flow.load(); }, [flow]);

  if (!flow) return <SkillsView view={previewView} preview />;
  const actions: SkillActions = {
    select: flow.select,
    create: flow.openCreate,
    edit: flow.openEdit,
    import: (file) => void flow.startImport(file),
    change: flow.change,
    save: (overwrite) => void flow.save(overwrite),
    cancel: flow.closeForm,
    remove: (id) => flow.remove(id),
    retry: () => void flow.load(),
    sendToAgent: api.bringSkillToTask,
  };
  return <SkillsView view={flow.view()} actions={actions} preview={preview} />;
}
