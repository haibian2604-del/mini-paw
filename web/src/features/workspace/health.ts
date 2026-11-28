import type { useLoad } from "@/features/careers/api";

export type WorkspaceHealth = ReturnType<typeof useLoad<{ status: string }>>;

export function workspaceHealthState({ data, error }: WorkspaceHealth) {
  if (error) return "failed";
  if (data === undefined) return "loading";
  return data?.status === "ok" ? "ready" : "failed";
}
