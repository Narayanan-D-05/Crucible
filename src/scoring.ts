/** Integer scoring, bit-identical to CrucibleArena.skillOf (Solidity truncates toward zero; so does BigInt). */
export const BPS = 10_000n;
export const BASELINE = 2_500n;
export const UNREVEALED_SKILL = -7_500n;

export function skillOf(probBps: number | bigint, outcome: boolean): bigint {
  const p = BigInt(probBps);
  if (p < 0n || p > BPS) throw new Error("probBps out of range");
  const o = outcome ? BPS : 0n;
  const d = p - o;
  return BASELINE - (d * d) / BPS;
}

export interface Tiers { minRating: bigint[]; ceiling: bigint[] }

export function tierOf(rating: bigint, t: Tiers): number {
  for (let i = t.minRating.length - 1; i > 0; i--) if (rating >= t.minRating[i]) return i;
  return 0;
}
