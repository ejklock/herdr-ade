// What a snapshot keeps of an element tree drawn on the recording stand-ins for the kit.
import type { ElementNode } from "@herdr-ade/view-program/testing";

/** A tree as one line per element, with what was called on it, which a snapshot keeps. */
export const outline = (node: ElementNode | string, depth = 0): string[] => {
  const indent = " ".repeat(depth);
  if (typeof node === "string") return [`${indent}${JSON.stringify(node)}`];
  const calls = JSON.stringify(node.calls.map(({ name, args }) => [name, ...args]));
  return [
    `${indent}${node.tag} ${JSON.stringify(node.args ?? [])} ${calls}`,
    ...node.children.flatMap((child) => outline(child, depth + 1)),
  ];
};
