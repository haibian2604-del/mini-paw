import { useEffect } from "react";

const guards = new Set<() => boolean>();

export function acceptHashChange(event: HashChangeEvent) {
  if (location.href !== event.newURL) return false;
  if ([...guards].every((allow) => allow())) return true;
  history.pushState(history.state, "", event.oldURL);
  return false;
}

export function useHashLeaveGuard(active: boolean, message: string, allowLeave?: () => boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (allowLeave?.()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const guard = () => !!allowLeave?.() || window.confirm(message);
    guards.add(guard);
    window.addEventListener("beforeunload", warn);
    return () => {
      guards.delete(guard);
      window.removeEventListener("beforeunload", warn);
    };
  }, [active, message, allowLeave]);
}
