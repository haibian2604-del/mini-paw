export function localDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function localDueTime(date: string, time: string) {
  const value = new Date(`${date}T${time}`);
  if (!date || !time || Number.isNaN(value.getTime())) throw new Error("请选择有效日期和时间。");
  const [hour, minute] = time.split(":").map(Number);
  if (localDate(value) !== date || value.getHours() !== hour || value.getMinutes() !== minute) {
    throw new Error("该本地时间不存在，请重新选择日期和时间。");
  }
  return value.toISOString();
}

export function classifyReminders<T extends { kind: string; due_at: string; is_due: boolean }>(items: T[], now = new Date()) {
  const week = new Date(now);
  week.setDate(week.getDate() + 7);
  return {
    today: items.filter(({ due_at, is_due }) => !is_due && localDate(new Date(due_at)) === localDate(now)),
    overdue: items.filter(({ is_due }) => is_due),
    upcoming: items.filter(({ kind, due_at, is_due }) =>
      kind === "interview" && !is_due && new Date(due_at) <= week),
  };
}
