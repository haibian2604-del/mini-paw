import { useEffect, useMemo, useReducer, useState } from "react";
import { api } from "@/features/careers/api";
import { collectionsChanged } from "@/features/collections/CollectionsPage";
import { githubApi } from "./api";
import { createAutoSync, createGithubView, parseViewParam, shouldAutoSync, type GithubDeps } from "./githubView";

const deps: GithubDeps = {
  getConnection: () => githubApi.getConnection(),
  testConnection: (token) => githubApi.testConnection(token),
  saveConnection: (token) => githubApi.saveConnection(token),
  deleteConnection: () => githubApi.deleteConnection(),
  cleanup: () => githubApi.cleanup(),
  summary: () => githubApi.summary(),
  sync: (body) => githubApi.sync(body),
  list: (resource, params, page, signal) => githubApi.list(resource, params, page, signal),
  markLocalRead: (threadId, updatedAt) => githubApi.markLocalRead(threadId, updatedAt),
  putPreferences: (repoId, body) => githubApi.putPreferences(repoId, body),
  collect: async (repo) => {
    await api("/api/collections", "PUT", {
      url: repo.html_url, title: repo.full_name, summary: (repo.description ?? "").slice(0, 12000), source: "GitHub",
    });
    collectionsChanged();
  },
  untrackAnonymous: (fullName) => githubApi.untrackAnonymous(fullName),
};

export function useGithubWorkspace(preview: boolean, viewParam: string | undefined) {
  const [, force] = useReducer((count: number) => count + 1, 0);
  const store = useMemo(() => (preview ? null : createGithubView(deps, force)), [preview]);
  const viewName = parseViewParam(viewParam);
  const active = store?.view().connection?.state === "active";
  // 挂载初始化（连接 + 当前视图）；viewName 变化由下一个 effect 处理。
  useEffect(() => { void store?.init(viewName); /* eslint-disable-line react-hooks/exhaustive-deps -- 仅挂载 */ }, [store]);
  useEffect(() => { void store?.setView(viewName); }, [store, viewName]);
  useEffect(() => {
    if (!store || !active) return;
    return createAutoSync({
      visible: () => document.visibilityState === "visible",
      listen: (change) => {
        const handler = () => change(document.visibilityState === "visible");
        document.addEventListener("visibilitychange", handler);
        return () => document.removeEventListener("visibilitychange", handler);
      },
      stale: () => shouldAutoSync(store.view().connection?.last_sync_at, Date.now()),
      run: () => store.syncView(),
      timers: {
        set: (fn, ms) => setTimeout(fn, ms),
        clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
    })();
  }, [store, active]);
  return store;
}

/** 冷却倒计时每秒走一次的重渲染时钟；仅在需要时启动。 */
export function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}
