export function ComputeDistance(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  let prior = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (const [row, character] of a.entries()) {
    const next = [row + 1];
    for (const [column, other] of b.entries()) {
      next.push(
        Math.min(
          (next[column] ?? 0) + 1,
          (prior[column + 1] ?? 0) + 1,
          (prior[column] ?? 0) + Number(character !== other),
        ),
      );
    }
    prior = next;
  }
  return prior[b.length] ?? 0;
}
