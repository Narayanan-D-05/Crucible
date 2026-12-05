import type { Hex } from "viem";

/** HCS audit-log message schema (v1). JSON, UTF-8, must fit one HCS message (< 1024 bytes). */
export type CommitMsg = { v: 1; t: "commit"; round: string; agent: Hex; commitment: Hex };
export type RevealMsg = { v: 1; t: "reveal"; round: string; agent: Hex; probBps: number; reasoning: string; nonce: Hex };
export type CrucibleMsg = CommitMsg | RevealMsg;

export const MAX_HCS_BYTES = 1024;

export function encodeMsg(m: CrucibleMsg): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify(m));
  if (bytes.length >= MAX_HCS_BYTES)
    throw new Error(`HCS message is ${bytes.length} bytes; limit is < ${MAX_HCS_BYTES}. Shorten the reasoning.`);
  return bytes;
}

/** Returns null for anything that is not a well-formed Crucible message (public topics accept spam). */
export function decodeMsg(bytes: Uint8Array): CrucibleMsg | null {
  try {
    const m = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (m?.v !== 1 || typeof m.round !== "string" || !/^\d+$/.test(m.round) || !/^0x[0-9a-fA-F]{40}$/.test(m.agent)) return null;
    if (m.t === "commit" && /^0x[0-9a-fA-F]{64}$/.test(m.commitment)) return m as CommitMsg;
    if (m.t === "reveal" && Number.isInteger(m.probBps) && typeof m.reasoning === "string" && /^0x[0-9a-fA-F]{64}$/.test(m.nonce)) return m as RevealMsg;
    return null;
  } catch { return null; }
}

/**
 * Revenue / cost ledger entry (HCS message type "ledger"). Amounts are tinybars of HBAR; `tx` is a Hedera transaction id
 * anyone can look up on HashScan / the mirror node. `verify` ignores these; `ledger` summarises them.
 */
export type LedgerMsg = {
  v: 1; t: "ledger"; kind: "cost" | "revenue"; agent: Hex; counterparty: string;
  amountTinybar: string; tx: string; memo: string;
};

export function encodeLedger(m: LedgerMsg): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify(m));
  if (bytes.length >= MAX_HCS_BYTES) throw new Error("ledger message too large");
  return bytes;
}

export function decodeLedger(bytes: Uint8Array): LedgerMsg | null {
  try {
    const m = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (m?.v === 1 && m.t === "ledger" && (m.kind === "cost" || m.kind === "revenue") && /^0x[0-9a-fA-F]{40}$/.test(m.agent)
      && /^\d+$/.test(m.amountTinybar) && typeof m.tx === "string" && typeof m.counterparty === "string") return m as LedgerMsg;
    return null;
  } catch { return null; }
}

export interface LedgerSummary { revenueTinybar: bigint; costTinybar: bigint; netTinybar: bigint; entries: LedgerMsg[] }

/** Sum an agent's (or everyone's) ledger entries from raw HCS records. */
export function summariseLedger(records: { bytes: Uint8Array }[], agent?: string): LedgerSummary {
  const entries = records.map((r) => decodeLedger(r.bytes)).filter((m): m is LedgerMsg => !!m && (!agent || m.agent.toLowerCase() === agent.toLowerCase()));
  const sum = (k: string) => entries.filter((e) => e.kind === k).reduce((s, e) => s + BigInt(e.amountTinybar), 0n);
  return { revenueTinybar: sum("revenue"), costTinybar: sum("cost"), netTinybar: sum("revenue") - sum("cost"), entries };
}
