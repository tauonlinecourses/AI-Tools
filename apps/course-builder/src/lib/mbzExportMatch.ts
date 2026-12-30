/**
 * Compare a page's current components with what the original .mbz maps to,
 * so export only rewrites what was actually edited.
 */
import { PINNED_BOTTOM_TYPES, type ComponentType } from "./types";

export interface ComponentLike {
  type: string;
  props: object;
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Sort keys (jsonb reorders them) and drop empty values (null / "" / undefined). */
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, normalize(v)])
    );
  }
  return value;
}

/** Stable text form of a component; random ids are numbered by first appearance. */
export function componentKey(component: ComponentLike): string {
  const ids = new Map<string, string>();
  return JSON.stringify([component.type, normalize(component.props)]).replace(UUID_RE, (id) => {
    if (!ids.has(id)) ids.set(id, `id${ids.size}`);
    return ids.get(id)!;
  });
}

/** Course Builder pins activities to the page bottom, so that move is not an edit. */
export function pinnedLast<T extends ComponentLike>(list: T[]): T[] {
  const pinned = (c: T) => PINNED_BOTTOM_TYPES.has(c.type as ComponentType);
  return [...list.filter((c) => !pinned(c)), ...list.filter(pinned)];
}

export function sameComponents(a: ComponentLike[], b: ComponentLike[]): boolean {
  if (a.length !== b.length) return false;
  const right = pinnedLast(b);
  return pinnedLast(a).every((c, i) => componentKey(c) === componentKey(right[i]!));
}

function sharedEdges(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  return start + end;
}

/**
 * For each current component, the index of the original component it came from, or -1 when new.
 * Unchanged components match first; edited ones pair with the most similar leftover of their type.
 * With `inPlace`, an edited component must also still sit between the same unchanged neighbours.
 */
export function matchToOriginal(
  original: ComponentLike[],
  current: ComponentLike[],
  { inPlace = false }: { inPlace?: boolean } = {}
): number[] {
  const originalKeys = original.map(componentKey);
  const currentKeys = current.map(componentKey);
  const free = new Set(original.keys());

  const result = currentKeys.map((key) => {
    for (const i of free) {
      if (originalKeys[i] === key) {
        free.delete(i);
        return i;
      }
    }
    return -1;
  });

  const unchanged = [...result];
  current.forEach((component, at) => {
    if (result[at] !== -1) return;
    const after = inPlace ? (unchanged.slice(0, at).reverse().find((i) => i !== -1) ?? -1) : -1;
    const before = inPlace ? unchanged.slice(at + 1).find((i) => i !== -1) : undefined;
    let best = -1;
    let bestScore = -1;
    for (const i of free) {
      if (original[i]!.type !== component.type) continue;
      if (i < after || i > (before ?? original.length)) continue;
      const score = sharedEdges(originalKeys[i]!, currentKeys[at]!);
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    }
    if (best !== -1) {
      result[at] = best;
      free.delete(best);
    }
  });
  return result;
}
