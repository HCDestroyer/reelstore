/** The 6-digit code a screen shows to be linked: typed with or without spaces, shown as "483 920". */
export const CODE_LENGTH = 6;

export function digitsOf(input: string): string {
  return input.replace(/\D/g, "").slice(0, CODE_LENGTH);
}

export function formatCode(input: string): string {
  const d = digitsOf(input);
  return d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
}

export function isCompleteCode(input: string): boolean {
  return digitsOf(input).length === CODE_LENGTH;
}
