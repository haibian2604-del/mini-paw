import { useEffect, useState } from "react";
import { exampleBrief, type Brief } from "@/features/workspace/examples";
import { fromRun, getBrief, readJson } from "./api";

export function useBriefHistory(path: string, preview: boolean) {
  const [briefs, setBriefs] = useState<Brief[]>(preview ? [exampleBrief] : []);
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(!preview);
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<{ path: string; brief?: Brief; error?: string } | null>(null);

  useEffect(() => {
    if (preview || (path !== "/" && path !== "/briefs")) return;
    const controller = new AbortController();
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
  }, [path, preview, attempt]);

  useEffect(() => {
    if (preview || !path.startsWith("/briefs/") || path === "/briefs/new") return;
    const controller = new AbortController();
    setDetail({ path });
    void getBrief(path.slice("/briefs/".length), controller.signal).then(
      (brief) => { if (!controller.signal.aborted) setDetail({ path, brief }); },
      (error: unknown) => {
        if (!controller.signal.aborted) setDetail({ path, error: error instanceof Error ? error.message : "无法读取简报。" });
      },
    );
    return () => controller.abort();
  }, [path, preview, attempt]);

  return {
    briefs,
    brief: preview ? briefs.find(({ id }) => path === `/briefs/${id}`) : detail?.path === path ? detail.brief : undefined,
    detailError: detail?.path === path ? detail.error : undefined,
    listError,
    loading,
    retry: () => setAttempt((previous) => previous + 1),
    completed: (brief: Brief) => setBriefs((previous) => [brief, ...previous.filter(({ id }) => id !== brief.id)]),
  };
}
