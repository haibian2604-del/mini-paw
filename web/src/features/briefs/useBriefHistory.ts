import { useEffect, useRef, useState } from "react";
import { exampleBrief, type Brief } from "@/features/workspace/examples";
import { fromRun, getBrief, readJson } from "./api";

export function useBriefHistory(path: string, preview: boolean) {
  const [briefs, setBriefs] = useState<Brief[]>(preview ? [exampleBrief] : []);
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(!preview);
  const [attempt, setAttempt] = useState(0);
  const listRequest = useRef<AbortController | null>(null);
  const [detail, setDetail] = useState<{ path: string; brief?: Brief; error?: string } | null>(null);

  // 简报历史已并入文档资料页，/documents 也需要读取列表；/briefs 列表旧链接会在 App 重定向，不再发请求。
  // 工作台面板（/dashboard）与文档资料页都展示简报历史；/ 为助手默认入口，不再读取列表。
  const showList = path === "/dashboard" || path === "/documents" || path.startsWith("/briefs/");
  useEffect(() => {
    if (preview || !showList) return;
    const controller = new AbortController();
    listRequest.current = controller;
    setLoading(true);
    setListError("");
    void readJson<{ items: Parameters<typeof fromRun>[0][] }>("/api/briefs", controller.signal).then(
      ({ items }) => {
        if (!controller.signal.aborted) setBriefs(items.map(fromRun));
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setListError(error instanceof Error ? error.message : "无法读取简报历史。");
      },
    ).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [showList, preview, attempt]);

  useEffect(() => {
    if (preview || !path.startsWith("/briefs/") || path === "/briefs/new") return;
    const controller = new AbortController();
    setDetail((previous) => previous?.path === path ? previous : { path });
    void getBrief(path.slice("/briefs/".length), controller.signal).then(
      (brief) => { if (!controller.signal.aborted) setDetail({ path, brief }); },
      (error: unknown) => {
        if (!controller.signal.aborted) setDetail({ path, error: error instanceof Error ? error.message : "无法读取简报。" });
      },
    );
    return () => controller.abort();
  }, [path, preview, attempt]);

  const hasRunning = briefs.some((brief) => brief.status === "running");
  useEffect(() => {
    if (preview || !showList || !hasRunning) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setAttempt((previous) => previous + 1);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [showList, preview, hasRunning]);

  function refreshAfterWrite() {
    if (preview) return;
    listRequest.current?.abort();
    setAttempt((previous) => previous + 1);
  }

  return {
    briefs,
    brief: preview ? briefs.find(({ id }) => path === `/briefs/${id}`) : detail?.path === path ? detail.brief : undefined,
    detailError: detail?.path === path ? detail.error : undefined,
    listError,
    loading,
    retry: () => setAttempt((previous) => previous + 1),
    remove: (id: string) => {
      refreshAfterWrite();
      setBriefs((previous) => previous.filter((brief) => brief.id !== id));
    },
    completed: (brief: Brief) => {
      refreshAfterWrite();
      setBriefs((previous) => [brief, ...previous.filter(({ id }) => id !== brief.id)]);
    },
  };
}
