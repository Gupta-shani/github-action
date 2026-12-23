/** Up to two initials of a person's name, for the round badge beside it ("Shani Gupta" -> "SG", "talib" -> "T"). */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('');
}
