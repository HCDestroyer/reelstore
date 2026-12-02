export type PasswordProblem = "short" | "mismatch" | "same" | null;

export const MIN_PASSWORD = 8;

/** What is wrong with a new password before asking the server (which checks again). */
export function passwordFormProblem(current: string, next: string, repeat: string): PasswordProblem {
  if (next.length < MIN_PASSWORD) return "short";
  if (next !== repeat) return "mismatch";
  if (next === current) return "same";
  return null;
}
