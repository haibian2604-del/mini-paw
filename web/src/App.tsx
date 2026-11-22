import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SourcePicker, type ConfirmedSource } from "@/features/documents/SourcePicker";

export default function App() {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [confirmedSources, setConfirmedSources] = useState<ConfirmedSource[]>([]);

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const response = await fetch("/api/health", { signal: controller.signal });
        const healthy = response.ok && (await response.json()).status === "ok";
        if (!controller.signal.aborted) setStatus(healthy ? "ready" : "failed");
      } catch {
        if (!controller.signal.aborted) setStatus("failed");
      }
    }

    void checkHealth();
    return () => controller.abort();
  }, [attempt]);

  return (
    <main className="mx-auto max-w-3xl px-6 py-16 sm:py-24">
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">mini-paw 工作台</h1>
      {status === "failed" ? (
        <div className="space-y-4">
          <Alert variant="destructive">
            <AlertDescription>无法连接本机服务，请确认服务已启动。</AlertDescription>
          </Alert>
          <Button
            onClick={() => {
              setStatus("loading");
              setAttempt((previous) => previous + 1);
            }}
          >
            重试
          </Button>
        </div>
      ) : (
        <p role="status" className="text-muted-foreground">
          {status === "loading" ? "正在检查本机服务…" : "本机服务已就绪"}
        </p>
      )}
      {status === "ready" && (
        <SourcePicker onConfirm={setConfirmedSources} />
      )}
      {confirmedSources.length > 0 && (
        <Alert className="mt-4" role="status">
          <AlertDescription>
            已确认 {confirmedSources.length} 份片段：{confirmedSources.map(({ name }) => name).join("、")}
          </AlertDescription>
        </Alert>
      )}
    </main>
  );
}
