export function localTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function formatCareerTime(value: string) {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZoneName: "shortOffset",
  });
}
