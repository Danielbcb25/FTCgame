import type { AutoStep } from './program';

/**
 * EDITING A PROGRAM AS BLOCKS — pure list operations, no DOM.
 *
 * A `repeat` and its `end` are ONE block with a body: it is moved, copied and removed whole, so no
 * operation here can leave a program with an unbalanced repeat.
 */

/** the `end` that closes the `repeat` at `i`, or the `repeat` an `end` at `i` closes */
export function pairOf(steps: readonly AutoStep[], i: number): number {
  const dir = steps[i].k === 'repeat' ? 1 : -1;
  let depth = 0;
  for (let j = i; j >= 0 && j < steps.length; j += dir) {
    if (steps[j].k === 'repeat') depth += dir;
    if (steps[j].k === 'end') depth -= dir;
    if (depth === 0) return j;
  }
  return -1;
}

/** the half-open range of steps the block at `i` is made of */
export function blockRange(steps: readonly AutoStep[], i: number): [from: number, to: number] {
  const k = steps[i].k;
  if (k !== 'repeat' && k !== 'end') return [i, i + 1];
  const p = pairOf(steps, i);
  return p < 0 ? [i, i + 1] : [Math.min(i, p), Math.max(i, p) + 1];
}

/** how many repeats each step sits inside; a `repeat` and its `end` are at their own level */
export function depths(steps: readonly AutoStep[]): number[] {
  let d = 0;
  return steps.map((s) => {
    if (s.k === 'end') return (d = Math.max(0, d - 1));
    return s.k === 'repeat' ? d++ : d;
  });
}

/** where a new block goes when the step at `i` is selected: after it, and INSIDE a selected repeat */
export const gapAfter = (steps: readonly AutoStep[], i: number | null): number =>
  i === null || i < 0 || i >= steps.length ? steps.length : i + 1;

export function insertAt(steps: readonly AutoStep[], gap: number, make: readonly AutoStep[]): AutoStep[] {
  return [...steps.slice(0, gap), ...make.map((s) => ({ ...s })), ...steps.slice(gap)];
}

/**
 * Move the block at `i` to `gap` (0 = before the first step, `length` = after the last). Null when
 * that changes nothing or would put a repeat inside itself. `at` is where the block landed.
 */
export function moveBlock(steps: readonly AutoStep[], i: number, gap: number): { steps: AutoStep[]; at: number } | null {
  if (i < 0 || i >= steps.length || gap < 0 || gap > steps.length) return null;
  const [a, b] = blockRange(steps, i);
  if (gap >= a && gap <= b) return null;
  const block = steps.slice(a, b);
  const rest = [...steps.slice(0, a), ...steps.slice(b)];
  const at = gap > a ? gap - block.length : gap;
  return { steps: insertAt(rest, at, block), at };
}

/** one place up or down, which is also how a block enters or leaves a repeat */
export function nudgeBlock(steps: readonly AutoStep[], i: number, d: 1 | -1): { steps: AutoStep[]; at: number } | null {
  if (steps[i]?.k === 'end') {
    // the END alone moves, so the repeat grows or shrinks by a step; never past another repeat
    const j = i + d;
    const other = steps[j];
    if (!other || other.k === 'repeat' || other.k === 'end') return null;
    const s = [...steps];
    [s[i], s[j]] = [s[j], s[i]];
    return { steps: s, at: j };
  }
  const [a, b] = blockRange(steps, i);
  return moveBlock(steps, i, d < 0 ? a - 1 : b + 1);
}

export function removeBlock(steps: readonly AutoStep[], i: number): AutoStep[] {
  const [a, b] = blockRange(steps, i);
  return [...steps.slice(0, a), ...steps.slice(b)];
}

/** a copy right after the block; `at` is the copy's first step */
export function duplicateBlock(steps: readonly AutoStep[], i: number): { steps: AutoStep[]; at: number } {
  const [a, b] = blockRange(steps, i);
  return { steps: insertAt(steps, b, steps.slice(a, b)), at: b };
}
