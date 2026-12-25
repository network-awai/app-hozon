// How long a share lasts (AWAI-3992). The default is a scored decision: docs/decisions/awai-3992-share-term.md.
export const SHARE_DAYS = [7, 30, 90, 365] as const;
export const DEFAULT_SHARE_DAYS = 30;
const DAY = 86_400_000;

export const shareEnd = (from: string, days: number): string => new Date(Date.parse(from) + days * DAY).toISOString();
/** A share from before this rule has no end and goes on until it is stopped. */
export const isExpired = (p: { readonly expiresAt?: unknown }, now: string): boolean =>
  p.expiresAt !== undefined && !(Date.parse(String(p.expiresAt)) > Date.parse(now));
export function shareTermProblem(expiresAt: unknown, now: string): string | undefined {
  const end = Date.parse(String(expiresAt)), at = Date.parse(now);
  if (!(end > at)) return "A share needs an end date in the future";
  return end > at + SHARE_DAYS.at(-1)! * DAY + 60_000 ? `A share lasts at most ${SHARE_DAYS.at(-1)} days` : undefined;
}
