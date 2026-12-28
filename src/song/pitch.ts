const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "A4" is 69. Throws on anything that is not a pitch. */
export function midi(pitch: string): number {
  const match = /^([A-G])(b|#)?(\d)$/.exec(pitch);
  const step = steps[match?.[1] ?? ""];
  if (!match || step === undefined) throw new Error(`Not a pitch: ${pitch}`);
  const accidental = match[2] === "b" ? -1 : match[2] === "#" ? 1 : 0;
  return 12 * (Number(match[3]) + 1) + step + accidental;
}
