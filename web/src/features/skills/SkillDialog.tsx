import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SKILL_SECRET_NOTICE } from "./api";
import type { SkillActions } from "./SkillsPage";
import type { SkillView } from "./skillFlow";

export const IMPORT_NOTICE = "本次导入仅包含此文件正文，引用的脚本、附件和其他文件需要补充为当前任务资料";

// 表单单独拆出：Dialog 的 portal 在 SSR 下不渲染内容，静态断言直接测这份标记。
export function SkillEditor({ view, actions }: { view: SkillView; actions: SkillActions }) {
  const form = view.form!;
  const disabled = Boolean(view.pending);
  const title = form.source === "import" ? "导入 SKILL.md" : form.id ? "编辑 Skill" : "新建 Skill";
  // 只有名称仍等于冲突记录的名称时「覆盖」才成立；改过名就是另存为新记录。
  const conflict = view.conflict && view.conflict.name === form.name.trim() ? view.conflict : null;
  return (
    <form className="space-y-3" aria-label={title} noValidate onSubmit={(event) => { event.preventDefault(); actions.save(); }}>
      {form.source === "import" && <p className="rounded-xl bg-[#FAF9F6] px-3 py-2 text-xs text-muted-foreground">{IMPORT_NOTICE}</p>}
      {!!view.warnings.length && (
        <ul aria-label="导入提示" className="space-y-1 rounded-xl bg-[#FAF9F6] px-3 py-2 text-xs text-muted-foreground">
          {view.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      )}
      {conflict && (
        <div className="space-y-1 rounded-xl border border-destructive/30 px-3 py-2 text-sm">
          <p>已存在同名 Skill「{conflict.name}」。</p>
          <p className="text-xs text-muted-foreground">可以覆盖该记录，或改名后另存为新 Skill。</p>
        </div>
      )}
      <label className="grid gap-1.5 text-sm font-medium">名称<Input value={form.name} maxLength={60} disabled={disabled}
        aria-required="true" onChange={(event) => actions.change({ name: event.target.value })} /></label>
      <label className="grid gap-1.5 text-sm font-medium">用途说明<Input value={form.description} maxLength={500} disabled={disabled}
        aria-required="true" onChange={(event) => actions.change({ description: event.target.value })} /></label>
      <label className="grid gap-1.5 text-sm font-medium">正文<Textarea rows={10} className="min-h-52" value={form.body} maxLength={12000}
        disabled={disabled} aria-required="true" onChange={(event) => actions.change({ body: event.target.value })} /></label>
      {view.formError && <p role="alert" className="text-sm text-destructive">{view.formError}</p>}
      <p className="text-xs text-muted-foreground">{SKILL_SECRET_NOTICE}</p>
      <div className="flex flex-wrap gap-2 pt-1">
        {conflict && <Button type="button" variant="outline" disabled={disabled} onClick={() => actions.save(true)}>覆盖同名 Skill</Button>}
        <Button type="submit" disabled={disabled}>{view.pending === "saving" ? "保存中…" : "保存"}</Button>
        <Button type="button" variant="outline" disabled={disabled} onClick={actions.cancel}>取消</Button>
      </div>
    </form>
  );
}

export function SkillDialog({ view, actions }: { view: SkillView; actions: SkillActions }) {
  const form = view.form;
  const title = form?.source === "import" ? "导入 SKILL.md" : form?.id ? "编辑 Skill" : "新建 Skill";
  return (
    <Dialog open={Boolean(form)} onOpenChange={(open) => { if (!open && !view.pending) actions.cancel(); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Skill 只保存在本机；正文用 Markdown 描述方法、输入要求和输出格式。</DialogDescription>
        </DialogHeader>
        {form && <SkillEditor view={view} actions={actions} />}
      </DialogContent>
    </Dialog>
  );
}
