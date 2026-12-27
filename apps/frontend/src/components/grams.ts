/** Format a gram quantity for display, switching to kg at 1000 g. Grams are
 * plain integers (not money), so ordinary arithmetic is fine here. */
export function formatGrams(grams: number): string {
  if (grams === 0) return '0 g';
  if (Math.abs(grams) >= 1000) return `${(grams / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })} kg`;
  return `${grams.toLocaleString()} g`;
}
