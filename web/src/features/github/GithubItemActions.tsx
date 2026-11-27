import { Bookmark, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { bringToChat } from "@/features/prompts/api";
import type { GithubActions } from "./githubView";

export function GithubItemActions({ title, url, detail, actions, preview, analysisOnly = false }: {
  title: string; url: string; detail?: string | null; actions: Pick<GithubActions, "collectStar">; preview: boolean; analysisOnly?: boolean;
}) {
  const safeUrl = url.startsWith("https://github.com/") ? url : "";
  return <div className="flex flex-wrap gap-1">
    <Button size="sm" variant="ghost" disabled={preview} onClick={() => bringToChat(
      ["帮我解读这条 GitHub 资料，说明背景和下一步。请依据以下内容，信息不足时指出缺口。", title, safeUrl, detail].filter(Boolean).join("\n").slice(0, 4000),
      "已带入 GitHub 资料，请检查内容后发送。",
    )}><MessageSquare aria-hidden="true" />带入 AI 助手</Button>
    {!analysisOnly && <Button size="sm" variant="ghost" title="保存到本机收藏库，解绑后仍保留" disabled={preview || !safeUrl}
      onClick={() => void actions.collectStar({ full_name: title, html_url: safeUrl, description: detail })}>
      <Bookmark aria-hidden="true" />收藏
    </Button>}
  </div>;
}
