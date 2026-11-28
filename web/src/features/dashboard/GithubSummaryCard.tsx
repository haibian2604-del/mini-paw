import { GithubApiError, type GithubSummary } from "@/features/github/api";

export type GithubCardView =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "banner"; text: string; href: string }
  | { kind: "card"; summary: GithubSummary };

export function githubCardState(summary?: GithubSummary, error?: GithubApiError): GithubCardView {
  if (summary) return { kind: "card", summary };
  if (error?.code === "github_reauth_required") return { kind: "banner", text: "GitHub 需要重新连接", href: "#/connections/github" };
  if (error?.code === "github_forbidden") return { kind: "banner", text: "GitHub 授权受限", href: "#/connections/github" };
  return { kind: "unavailable" };
}

export function createGithubCard(deps: { summary(): Promise<GithubSummary> }, notify: () => void) {
  let view: GithubCardView = { kind: "loading" };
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
  if (view.kind === "loading") return <p role="status" className="text-sm">正在读取 GitHub 摘要…</p>;
  if (view.kind === "unavailable") return <p role="status" className="text-sm">GitHub 摘要暂不可用，请检查连接设置。</p>;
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
