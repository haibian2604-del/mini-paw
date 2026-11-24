import { expect, test } from "vitest";
import { dailyCategory, groupDailySections } from "./reading";
import type { DailyItem } from "./api";

test("upstream categories merge into reading groups and retain unfamiliar news", () => {
  expect(["模型与基准", "开源项目", "论文研究", "实用教程", "融资", "行业动态"].map(dailyCategory))
    .toEqual(["模型发布/更新", "产品发布/更新", "论文研究", "技巧与观点", "行业动态", "行业动态"]);
  const news: DailyItem = {title:"报道",summary:"摘要",source:{name:"来源"},links:{aihot:null,original:null}};
  const groups = groupDailySections([{label:"模型与基准",items:[news]},{label:"模型发布/更新",items:[news]},{label:"未知栏目",items:[news]}]);
  expect(groups.map(({label,items}) => [label,items.length])).toEqual([["模型发布/更新",2],["行业动态",1]]);
});
