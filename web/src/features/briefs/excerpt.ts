import type { Brief } from "@/features/workspace/examples";

// 简报摘要的纯文本清洗：优先 summary，缺省回退到 markdown 正文。
// 不走 react-markdown 渲染（列表摘要只需要一段纯文本），用最小的确定性规则去掉
// markdown 记号；只删「行首列表符号 + 空格」，普通文本里的连字符（如 e-mail、2024-01）原样保留。
export function briefExcerpt(brief: Pick<Brief, "summary" | "markdown">) {
  return markdownToPlainText(brief.summary ?? brief.markdown);
}

export function markdownToPlainText(input: string) {
  return input
    .replace(/\[S\d\]/g, "")                                    // 来源引用标记
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")                   // 图片 → alt 文本
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")                    // 链接 → 链接文字
    .replace(/^[ \t]{0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/gm, "") // 水平分割线（--- *** ___）
    .replace(/^([ \t]{0,3})#{1,6}[ \t]+/gm, "$1")               // 标题 #
    .replace(/^([ \t]*)>[ \t]?/gm, "$1")                        // 引用 >
    .replace(/^([ \t]*)[-*+][ \t]+/gm, "$1")                    // 无序列表符号（要求后随空白，不碰普通连字符）
    .replace(/^([ \t]*)\d+[.)][ \t]+/gm, "$1")                  // 有序列表编号
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")            // 粗体
    .replace(/(\*|_)(?=\S)([\s\S]*?\S)\1/g, "$2")               // 斜体（后于粗体）
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")                   // 删除线
    .replace(/`([^`]*)`/g, "$1")                                // 行内代码
    .replace(/\s+/g, " ")                                       // 压平换行与连续空白
    .trim();
}
