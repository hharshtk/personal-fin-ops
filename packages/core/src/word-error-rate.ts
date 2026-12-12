const words = (text: string): string[] =>
  text.normalize("NFKC").toLowerCase().replace(/[’']/gu, "").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** The minimum word edits needed to match the reference, ignoring case and punctuation. */
export function wordErrorRate(reference: string, transcript: string) {
  const expected = words(reference);
  if (expected.length === 0) return null;
  const actual = words(transcript);
  let previous = Array.from({ length: actual.length + 1 }, (_, index) => index);
  let current = new Array<number>(previous.length);

  for (let i = 1; i <= expected.length; i++) {
    current[0] = i;
    for (let j = 1; j <= actual.length; j++) {
      const substitution = expected[i - 1] === actual[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + substitution);
    }
    [previous, current] = [current, previous];
  }

  const edits = previous[actual.length];
  return { edits, referenceWords: expected.length, rate: edits / expected.length };
}
