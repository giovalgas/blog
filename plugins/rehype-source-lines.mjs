const commentableTags = new Set([
  "p",
  "h2",
  "h3",
  "h4",
  "li",
  "pre",
  "blockquote",
  "table",
  "figure",
]);

function markNode(node) {
  const line = node.position?.start?.line;
  if (!line) return;

  if (node.type === "element" && commentableTags.has(node.tagName)) {
    node.properties = { ...node.properties, dataLine: String(line) };
  }

  if (node.type === "mdxJsxFlowElement") {
    node.attributes = [
      ...(node.attributes ?? []),
      { type: "mdxJsxAttribute", name: "data-line", value: String(line) },
    ];
  }
}

function walk(node) {
  markNode(node);
  if (node.type === "element" && node.tagName === "pre") return;
  for (const child of node.children ?? []) walk(child);
}

export default function rehypeSourceLines() {
  return (tree) => walk(tree);
}
