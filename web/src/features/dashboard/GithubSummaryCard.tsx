import { GithubApiError, type GithubSummary } from "@/features/github/api";

// 工作台摘要卡：GET /api/github/summary 一次，未连接(409)或请求失败 → 整卡隐藏；
// 401 reauth / 403 forbidden → 单行横幅；成功 → 三个计数各链到对应筛选视图。
export type GithubCardView =
  | { kind: "hidden" }
  | { kind: "banner"; text: string; href: string }
  | { kind: "card"; summary: GithubSummary };

export function githubCardState(summary?: GithubSummary, error?: GithubApiError): GithubCardView {
  if (summary) return { kind: "card", summary };
  if (error?.code === "github_reauth_required") return { kind: "banner", text: "GitHub 需要重新连接", href: "#/connections/github" };
  if (error?.code === "github_forbidden") return { kind: "banner", text: "GitHub 授权受限", href: "#/connections/github" };
  return { kind: "hidden" };
}

export function createGithubCard(deps: { summary(): Promise<GithubSummary> }, notify: () => void) {
  let view: GithubCardView = { kind: "hidden" };
  return {
    view: () => view,
    async init() {
      try {
        view = githubCardState(await deps.summary());
      } catch (err) {
        view = githubCardState(undefined, err instanceof GithubApiError ? err : undefined);
      }
      notify();
    },
  };
}

const CARD_PARTS = [
  { key: "local_unread_count", view: "notifications", label: (n: number) => `${n} 条未读通知` },
  { key: "assigned_issue_count", view: "issues", label: (n: number) => `${n} 个待办 Issue` },
  { key: "review_requested_count", view: "pulls", label: (n: number) => `${n} 个待审 PR` },
] as const;

export function GithubSummaryCard({ view }: { view: GithubCardView }) {
  if (view.kind === "hidden") return null;
  if (view.kind === "banner") {
    return <p role="status" className="mb-3 text-sm"><a className="work-link" href={view.href}>{view.text}</a></p>;
  }
  const s = view.summary;
  return <div role="status" aria-label="GitHub 待处理摘要" className="mb-3 text-sm">
    <p className="font-medium">GitHub</p>
    <p className="text-muted-foreground">
      {CARD_PARTS.map(({ key, view: name, label }, index) => <span key={key}>
        {index > 0 && " · "}<a className="work-link" href={`#/connections/github?view=${name}`}>{label(s[key])}</a>
      </span>)}
    </p>
  </div>;
}
