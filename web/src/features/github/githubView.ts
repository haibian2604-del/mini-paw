import type {
  GithubConnection, GithubSummary, GithubTestResult, ListEnvelope, ListResource, NotificationItem,
  GithubViewName, RepoItem, RepoPreferences, StarItem, SyncRequest, SyncResult,
} from "./api";

const FALLBACK = "操作失败，请重试。";
const message = (err: unknown) => (err instanceof Error ? err.message : FALLBACK);
const allowedAt = (err: unknown) => (err as { nextAllowedAt?: string | null })?.nextAllowedAt;

// ---------- 纯函数 ----------

const VIEWS = ["overview", "repos", "notifications", "issues", "pulls", "stars"] as const;

export function parseViewParam(value: string | null | undefined): GithubViewName {
  return (VIEWS as readonly string[]).includes(value ?? "") ? (value as GithubViewName) : "overview";
}

export const SYNC_INTERVAL_MS = 300_000;

export function shouldAutoSync(lastSyncAt: string | null | undefined, now: number, maxAgeSeconds = 300): boolean {
  if (!lastSyncAt) return true;
  const at = Date.parse(lastSyncAt);
  return Number.isNaN(at) || now - at > maxAgeSeconds * 1000;
}

export function cooldownSeconds(target: string | null | undefined, now: number): number {
  if (!target) return 0;
  const at = Date.parse(target);
  return Number.isNaN(at) ? 0 : Math.max(0, Math.ceil((at - now) / 1000));
}

const dateOnly = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short" });

export function formatRelative(at: string | null | undefined, now: number): string {
  if (!at) return "尚未同步";
  const parsed = Date.parse(at);
  if (Number.isNaN(parsed)) return "—";
  const seconds = Math.round((now - parsed) / 1000);
  if (seconds < 60) return "刚刚";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  if (seconds < 30 * 86400) return `${Math.floor(seconds / 86400)} 天前`;
  return dateOnly.format(new Date(parsed));
}

export type GithubFilters = {
  repos: { affiliation: string };
  notifications: { local_read: string };
  issues: { filter: string; state: string; repo: string };
  pulls: { filter: string; state: string; repo: string };
};

export function defaultFilters(): GithubFilters {
  return {
    repos: { affiliation: "all" },
    notifications: { local_read: "all" },
    issues: { filter: "assigned", state: "open", repo: "" },
    pulls: { filter: "review_requested", state: "open", repo: "" },
  };
}

export const AFFILIATION_OPTIONS = [
  { value: "all", label: "全部" }, { value: "owner", label: "我拥有的" },
  { value: "collaborator", label: "协作的" }, { value: "organization_member", label: "组织的" },
];
export const LOCAL_READ_OPTIONS = [
  { value: "all", label: "全部" }, { value: "unread", label: "未读" }, { value: "read", label: "已读" },
];
export const ISSUE_FILTER_OPTIONS = [
  { value: "created", label: "我创建的" }, { value: "assigned", label: "分配给我" }, { value: "mentioned", label: "提到我" },
];
export const PULL_FILTER_OPTIONS = [
  { value: "created", label: "我创建的" }, { value: "review_requested", label: "等待我审阅" },
];
export const STATE_OPTIONS = [
  { value: "open", label: "未关闭" }, { value: "closed", label: "已关闭" }, { value: "all", label: "全部" },
];

// ---------- 自动同步：前台可见且数据过期时才请求 ----------

export type AutoSyncDeps = {
  visible(): boolean;
  listen(change: (visible: boolean) => void): () => void;
  stale(): boolean;
  run(): Promise<unknown>;
  timers: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
};

export function createAutoSync(deps: AutoSyncDeps) {
  let handle: unknown;
  let off: (() => void) | undefined;
  function arm() {
    deps.timers.clear(handle);
    handle = deps.timers.set(() => {
      arm();
      if (deps.visible() && deps.stale()) void deps.run();
    }, SYNC_INTERVAL_MS);
  }
  function onVisible(visible: boolean) {
    if (!visible) {
      deps.timers.clear(handle);
      return;
    }
    arm();
    if (deps.stale()) void deps.run();
  }
  return () => {
    off?.();
    off = deps.listen(onVisible);
    onVisible(deps.visible());
    return () => {
      off?.();
      off = undefined;
      deps.timers.clear(handle);
    };
  };
}

// ---------- 连接令牌表单：令牌只在输入态保留，提交后立即清空 ----------

export type ConnectionFormView = { token: string; testing: boolean; saving: boolean; result?: GithubTestResult; error?: string };

export function createConnectionForm(deps: {
  test(token: string): Promise<GithubTestResult>;
  save(token: string): Promise<unknown>;
  done(): Promise<unknown>;
}, notify: () => void) {
  let token = "";
  let testing = false;
  let saving = false;
  let result: GithubTestResult | undefined;
  let error: string | undefined;
  const view = (): ConnectionFormView => ({ token, testing, saving, result, error });
  return {
    view,
    setToken(next: string) {
      token = next;
      notify();
    },
    async submitTest() {
      const value = token.trim();
      if (!value || testing) return;
      testing = true;
      result = undefined;
      error = undefined;
      notify();
      try {
        result = await deps.test(value);
      } catch (err) {
        error = message(err);
      } finally {
        testing = false;
        notify();
      }
    },
    async submitSave() {
      const value = token.trim();
      if (!value || saving) return;
      saving = true;
      error = undefined;
      notify();
      try {
        await deps.save(value);
        token = "";
        result = undefined;
        await deps.done();
      } catch (err) {
        error = message(err);
        token = "";
      } finally {
        saving = false;
        notify();
      }
    },
    reset() {
      token = "";
      result = undefined;
      error = undefined;
      notify();
    },
  };
}

export type ConnectionForm = ReturnType<typeof createConnectionForm>;

// ---------- 页面状态机：连接、六个视图的列表与筛选、同步 ----------

type ListState = {
  trackedRepos?: string[];
  items: unknown[]; loading: boolean; error?: string; stale: boolean; partial: boolean;
  checkedAt: string | null; nextPage: number | null; nextAllowedAt: string | null; errorCode: string | null;
  page: number; kept: number; key?: string; pending?: string; seq: number; abort?: AbortController;
};

const newList = (): ListState => ({
  items: [], loading: false, stale: false, partial: false, checkedAt: null,
  nextPage: null, nextAllowedAt: null, errorCode: null, page: 1, kept: 0, seq: 0,
});

export type ListView = {
  trackedRepos?: string[];
  items: unknown[]; loading: boolean; error?: string; stale: boolean; partial: boolean;
  checkedAt: string | null; nextPage: number | null; nextAllowedAt: string | null; errorCode: string | null; page: number;
};

const snapshot = (state: ListState): ListView => ({
  trackedRepos: state.trackedRepos, items: state.items, loading: state.loading, error: state.error, stale: state.stale, partial: state.partial,
  checkedAt: state.checkedAt, nextPage: state.nextPage, nextAllowedAt: state.nextAllowedAt,
  errorCode: state.errorCode, page: state.page,
});

export type GithubView = {
  ready: boolean;
  connection: GithubConnection | null | undefined;
  viewName: GithubViewName;
  syncing: boolean;
  lastResult?: SyncResult;
  error?: string;
  notice?: string;
  cooldown: string | null;
  cleanupPending: boolean;
  summary?: GithubSummary;
  summaryError?: string;
  lists: Record<ListResource, ListView>;
  filters: GithubFilters;
  repoOptions: string[];
  form: ConnectionFormView;
};

export type GithubDeps = {
  getConnection(): Promise<GithubConnection | null>;
  testConnection(token: string): Promise<GithubTestResult>;
  saveConnection(token: string): Promise<GithubConnection>;
  deleteConnection(): Promise<unknown>;
  cleanup(): Promise<unknown>;
  summary(): Promise<GithubSummary>;
  sync(body: SyncRequest): Promise<SyncResult>;
  list(resource: ListResource, params: Record<string, string>, page: number, signal?: AbortSignal): Promise<ListEnvelope<unknown>>;
  markLocalRead(threadId: string, updatedAt: string): Promise<unknown>;
  putPreferences(repoId: number, body: { tracked?: boolean; tags?: string[]; note?: string }): Promise<RepoPreferences>;
  collect(repo: { html_url: string; full_name: string; description?: string | null }): Promise<unknown>;
  untrackAnonymous(fullName: string): Promise<unknown>;
};

export type GithubActions = {
  setToken(value: string): void;
  submitTest(): void;
  submitSave(): void;
  resetForm(): void;
  markRead(item: NotificationItem): void;
  toggleTracked(item: RepoItem, tracked: boolean): void;
  saveStarsMeta(repo: StarItem, tags: string[], note: string): void;
  collectStar(repo: StarItem): void;
  loadMoreStars(): void;
  syncView(): void;
  setView(name: GithubViewName): void;
  setFilter(name: GithubViewName, patch: Record<string, string>): void;
  disconnect(): void;
  cleanupRetry(): void;
};

const OVERVIEW_RESOURCES = ["notifications", "issues", "pulls", "activity"] as const;

export function createGithubView(deps: GithubDeps, notify: () => void) {
  let ready = false;
  let connection: GithubConnection | null | undefined;
  let viewName: GithubViewName = "overview";
  let syncing = false;
  let lastResult: SyncResult | undefined;
  let error: string | undefined;
  let notice: string | undefined;
  let cooldown: string | null = null;
  let cleanupPending = false;
  let summary: GithubSummary | undefined;
  let summaryError: string | undefined;
  const filters = defaultFilters();
  const prefs: Record<number, { tracked?: boolean; tags?: string[]; note?: string }> = {};
  const lists: Record<ListResource, ListState> = {
    repos: newList(), notifications: newList(), issues: newList(),
    pulls: newList(), stars: newList(), activity: newList(),
  };
  const form = createConnectionForm({ test: deps.testConnection, save: deps.saveConnection, done: reloadConnection }, notify);

  function listParams(name: ListResource): Record<string, string> {
    const params: Record<string, string> = {};
    if (name === "repos") params.affiliation = filters.repos.affiliation;
    if (name === "notifications") params.local_read = filters.notifications.local_read;
    if (name === "issues" || name === "pulls") {
      const current = filters[name];
      params.filter = current.filter;
      params.state = current.state;
      if (current.repo) params.repo = current.repo;
    }
    return params;
  }

  function loadSummary(): Promise<void> {
    summaryError = undefined;
    return deps.summary().then((incoming) => { summary = incoming; }).catch((err: unknown) => { summaryError = message(err); }).finally(notify);
  }

  function loadList(name: ListResource, page = 1, mode: "replace" | "append" | "refresh" = "replace"): Promise<void> {
    const state = lists[name];
    const params = listParams(name);
    const key = `${name}?${new URLSearchParams({ ...params, page: String(page) })}`;
    const request = ++state.seq;
    state.abort?.abort();
    const abort = new AbortController();
    state.abort = abort;
    state.pending = key;
    state.loading = true;
    state.error = undefined;
    notify();
    return deps.list(name, params, page, abort.signal).then((incoming) => {
      // 上一轮请求的晚到结果（含 abort 拒绝）一律丢弃：序号 + 请求键双保险。
      if (request !== state.seq || state.pending !== key) return;
      if (name === "stars") applyPrefs(incoming.items as StarItem[]);
      const previous = state.items;
      Object.assign(state, {
        items: mode === "append" ? [...previous, ...incoming.items]
          : mode === "refresh" ? mergeStars(previous, state.kept, incoming.items as StarItem[])
          : incoming.items,
        trackedRepos: incoming.tracked_repos,
        kept: mode === "append" ? previous.length : mode === "refresh" ? state.kept : 0,
        loading: false, pending: undefined, key, page,
        stale: incoming.stale, partial: incoming.partial, checkedAt: incoming.checked_at,
        nextPage: incoming.next_page, nextAllowedAt: incoming.next_allowed_at, errorCode: incoming.error,
      });
      notify();
    }).catch((err: unknown) => {
      if (abort.signal.aborted || request !== state.seq) return;
      // 失败不清空已有列表：保留旧数据，靠 stale 标记说明缓存状态。
      Object.assign(state, { loading: false, pending: undefined, error: message(err) });
      const at = allowedAt(err);
      if (at) state.nextAllowedAt = at;
      notify();
    });
  }

  // Stars 刷新当前页：前 kept 条（第 1..N-1 页）原样保留，最后一页窗口整体换成新拉取的结果；
  // 与保留段同 full_name 的条目去重，避免上游位移造成重复（UI 行键也是 full_name）。
  function mergeStars(items: unknown[], kept: number, incoming: StarItem[]): unknown[] {
    const head = items.slice(0, kept);
    const seen = new Set(head.map((item) => (item as StarItem).full_name));
    return [...head, ...incoming.filter((item) => !seen.has(item.full_name))];
  }

  function ensureList(name: ListResource): Promise<unknown> {
    const state = lists[name];
    if (state.key || state.loading || state.pending) return Promise.resolve();
    return loadList(name);
  }

  function ensureLoaded(name: GithubViewName): Promise<unknown> {
    if (name === "overview") {
      const jobs = OVERVIEW_RESOURCES.map((resource) => ensureList(resource));
      if (!summary && !summaryError) jobs.push(loadSummary());
      return Promise.all(jobs);
    }
    return ensureList(name);
  }

  function applyPrefs(items: StarItem[]) {
    for (const item of items) {
      if (item.id == null) continue;
      const pref = prefs[item.id];
      if (pref) {
        if (pref.tags !== undefined) item.tags = pref.tags;
        if (pref.note !== undefined) item.note = pref.note;
        if (pref.tracked !== undefined) item.tracked_local = pref.tracked;
      }
    }
  }

  function patchRepo(fullName: string, patch: Partial<RepoItem & StarItem>) {
    for (const name of ["repos", "stars"] as const) {
      lists[name].items = lists[name].items.map((item) =>
        (item as RepoItem).full_name === fullName ? { ...(item as RepoItem), ...patch } : item);
    }
  }

  async function reloadConnection() {
    // 不在成功路径清 error：同步/操作的报错要留在页面上直到下一次动作。
    try {
      connection = await deps.getConnection();
    } catch (err) {
      error = message(err);
    }
    ready = true;
    notify();
    if (connection?.state === "active") await ensureLoaded(viewName);
  }

  function reload(name: GithubViewName): Promise<unknown> {
    if (name === "overview") {
      summary = undefined;
      return Promise.all([...OVERVIEW_RESOURCES.map((resource) => loadList(resource)), loadSummary()]);
    }
    // Stars 刷新当前页（保留累积分页，见 mergeStars）；其余视图停留在第一页并覆盖旧内容。
    if (name === "stars") return loadList("stars", lists.stars.page, "refresh");
    return loadList(name as ListResource, 1);
  }

  function init(name: GithubViewName): Promise<unknown> {
    viewName = name;
    // 非 active（未连接/需重授权/受限）不拉列表；reloadConnection 内部只在 active 时加载。
    return reloadConnection();
  }

  async function setView(name: GithubViewName) {
    if (name === viewName) return;
    viewName = name;
    notify();
    await ensureLoaded(name);
  }

  function setFilter(name: GithubViewName, patch: Record<string, string>) {
    if (name === "overview") return;
    const current = filters[name as keyof GithubFilters] as Record<string, string>;
    filters[name as keyof GithubFilters] = { ...current, ...patch } as never;
    return loadList(name as ListResource);
  }

  async function syncView() {
    if (syncing) return;
    const name = viewName;
    syncing = true;
    error = undefined;
    notice = undefined;
    notify();
    try {
      const result = await deps.sync({
        resource: name,
        filter: name === "overview" ? {} : listParams(name as ListResource),
        page: name === "stars" ? lists.stars.page : 1,  // Stars 刷新当前最后一页
      });
      lastResult = result;
      cooldown = null;
      if (result.failed.length) notice = `已同步 ${result.updated.length} 项，${result.failed.length} 项未更新。`;
    } catch (err) {
      error = message(err);
      const at = allowedAt(err);
      if (at) cooldown = at;
    } finally {
      syncing = false;
      notify();
    }
    await Promise.all([reloadConnection(), reload(name)]);
  }

  async function loadMoreStars() {
    const state = lists.stars;
    if (syncing || state.loading || state.pending || !state.nextPage) return;
    syncing = true;
    error = undefined;
    notify();
    try {
      await deps.sync({ resource: "stars", filter: {}, page: state.nextPage });
    } catch (err) {
      error = message(err);
      const at = allowedAt(err);
      if (at) cooldown = at;
      syncing = false;
      notify();
      return;
    }
    syncing = false;
    await loadList("stars", state.nextPage, "append");
  }

  async function markRead(item: NotificationItem) {
    try {
      await deps.markLocalRead(item.id, item.updated_at);
      const state = lists.notifications;
      state.items = state.items.map((row) =>
        (row as NotificationItem).id === item.id ? { ...(row as NotificationItem), local_read: true } : row);
    } catch (err) {
      lists.notifications.error = message(err);
    }
    notify();
  }

  async function toggleTracked(item: RepoItem, tracked: boolean) {
    error = undefined;
    notice = undefined;
    try {
      if (item.id == null) {
        if (tracked) {  // 匿名行只能公开取消追踪，无法账号侧重点追踪
          error = "匿名仓库不支持重点追踪，请刷新仓库列表。";
          notify();
          return;
        }
        await deps.untrackAnonymous(item.full_name);
      }
      else {
        const pref = await deps.putPreferences(item.id, { tracked });
        prefs[item.id] = { ...prefs[item.id], tracked: pref.tracked };
      }
      patchRepo(item.full_name, { tracked_local: tracked });
      void loadList("activity");
    } catch (err) {
      error = message(err);
    }
    notify();
  }

  async function saveStarsMeta(repo: StarItem, tags: string[], note: string) {
    if (repo.id == null) return;
    error = undefined;
    notice = undefined;
    if (tags.length > 10 || tags.some((tag) => tag.length > 40)) {
      error = "标签最多 10 个、单个不超过 40 字符。";
      notify();
      return;
    }
    try {
      const pref = await deps.putPreferences(repo.id, { tags, note });
      prefs[repo.id] = { ...prefs[repo.id], tags: pref.tags, note: pref.note };
      patchRepo(repo.full_name, { tags: pref.tags, note: pref.note });
      notice = "已保存标签与备注。";
    } catch (err) {
      error = message(err);
    }
    notify();
  }

  async function collectStar(repo: StarItem) {
    error = undefined;
    notice = undefined;
    try {
      await deps.collect(repo);
      notice = "已加入收藏。";
    } catch (err) {
      error = message(err);
    }
    notify();
  }

  async function disconnect() {
    error = undefined;
    try {
      await deps.deleteConnection();
    } catch (err) {
      // 503 cleanup_pending：账号数据已不可读，仅钥匙串残留待重试。
      error = message(err);
      cleanupPending = (err as { cleanupPending?: boolean }).cleanupPending === true;
    }
    await reloadConnection();
  }

  async function cleanupRetry() {
    try {
      await deps.cleanup();
      error = undefined;
      cleanupPending = false;
      notice = "钥匙串残留已清理。";
    } catch (err) {
      error = message(err);
    }
    await reloadConnection();
  }

  function view(): GithubView {
    return {
      ready, connection, viewName, syncing, lastResult, error, notice, cooldown, cleanupPending,
      summary, summaryError,
      lists: {
        repos: snapshot(lists.repos), notifications: snapshot(lists.notifications),
        issues: snapshot(lists.issues), pulls: snapshot(lists.pulls),
        stars: snapshot(lists.stars), activity: snapshot(lists.activity),
      },
      filters,
      repoOptions: [...new Set((lists.repos.items as RepoItem[]).map((item) => item.full_name))],
      form: form.view(),
    };
  }

  return {
    view, init, setView, setFilter, syncView, loadMoreStars, markRead, toggleTracked,
    saveStarsMeta, collectStar, disconnect, cleanupRetry, reloadConnection, form,
    // 表单动作提升到顶层，页面组件统一经 actions 调用。
    setToken: form.setToken, submitTest: form.submitTest, submitSave: form.submitSave, resetForm: form.reset,
  };
}

export type GithubController = ReturnType<typeof createGithubView>;
