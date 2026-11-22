type Node = {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
};

export function sourceReferences(sources: { source_id: string }[]) {
  const valid = new Set(sources.map(({ source_id }) => source_id));
  return function transform(node: Node) {
    if (!node.children || node.type === "link" || node.type === "linkReference") return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text" || !child.value) {
        transform(child);
        return [child];
      }
      return child.value.split(/(\[S[1-4]\])/).filter(Boolean).map((text): Node => {
        const id = text.slice(1, -1);
        if (!valid.has(id)) return { type: "text", value: text };
        return { type: "link", url: `#source-${id}`, children: [{ type: "text", value: text }] };
      });
    });
  };
}
