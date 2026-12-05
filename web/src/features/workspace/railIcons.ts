import { createLucideIcon } from "lucide-react";

// 左侧主导航的四个原创图标：24px 网格、2px 圆角线性笔画（沿用 lucide 默认描边），
// 与 rail 21px 的实际渲染尺寸对齐。元素间保留 ≥3 网格单位的中线间隙，缩小后仍可辨。
// 品牌位、设置与各子页图标继续使用 lucide 原图标。

// 工作台：窄栏 + 宽栏的工作面板组合，宽栏内再分标题区与内容区。
export const RailWorkspace = createLucideIcon("RailWorkspace", [
  ["rect", { x: "3", y: "4", width: "18", height: "16", rx: "2", ry: "2" }],
  ["path", { d: "M9 4v16" }],
  ["path", { d: "M9 11h12" }],
]);

// AI 助手：短圆对话泡，内嵌一枚四角小星点。
export const RailAssistant = createLucideIcon("RailAssistant", [
  ["path", { d: "M19.5 15.5h-8.7l-3.3 3V7.5a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3z" }],
  ["path", { d: "M13.5 7c.45 1.9 1.3 2.75 3.2 3.2-1.9.45-2.75 1.3-3.2 3.2-.45-1.9-1.3-2.75-3.2-3.2 1.9-.45 2.75-1.3 3.2-3.2z" }],
]);

// 文档资料：带标签的文件夹，内放一张带两行文字的资料。
export const RailLibrary = createLucideIcon("RailLibrary", [
  ["path", { d: "M20.8 18.2V8.4a1.6 1.6 0 0 0-1.6-1.6h-6.4a1.6 1.6 0 0 1-1.34-.73l-.72-1.14A1.6 1.6 0 0 0 9.4 4.2H4.8A1.8 1.8 0 0 0 3 6v12.2A1.8 1.8 0 0 0 4.8 20h14.2a1.8 1.8 0 0 0 1.8-1.8z" }],
  ["rect", { x: "8.2", y: "10", width: "7.6", height: "7", rx: "1", ry: "1" }],
  ["path", { d: "M10.2 12.2h3.6" }],
  ["path", { d: "M10.2 14.7h3.6" }],
]);

// 随记：单页速记（两行笔记），右下角一支短笔划压在页角。
export const RailNote = createLucideIcon("RailNote", [
  ["path", { d: "M17.5 7.3V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.9" }],
  ["path", { d: "M7.2 7.6h6.6" }],
  ["path", { d: "M7.2 11.2h4.2" }],
  ["path", { d: "M21.5 12.4a1.7 1.7 0 0 0-2.4-2.4l-6.2 6.2-.8 2.9 3.2-.9 6.2-6.2z" }],
]);
