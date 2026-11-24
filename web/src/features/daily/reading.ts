import type { DailySection } from "./api";

export const DAILY_CATEGORIES = ["模型发布/更新", "产品发布/更新", "行业动态", "论文研究", "技巧与观点"];

export function dailyCategory(label: string): string {
  if (DAILY_CATEGORIES.includes(label)) return label;
  if (/论文|研究/.test(label)) return "论文研究";
  if (/技巧|观点|教程|实践/.test(label)) return "技巧与观点";
  if (/模型|基准|评测/.test(label)) return "模型发布/更新";
  if (/产品|工具|开源|应用/.test(label)) return "产品发布/更新";
  return "行业动态";
}

export function groupDailySections(sections: DailySection[]): DailySection[] {
  const grouped = new Map<string, DailySection>();
  for (const section of sections) {
    const label = dailyCategory(section.label);
    const group = grouped.get(label) ?? { label, items: [] };
    group.items.push(...section.items);
    grouped.set(label, group);
  }
  return DAILY_CATEGORIES.map((label) => grouped.get(label)).filter(
    (section): section is DailySection => !!section?.items.length,
  );
}
