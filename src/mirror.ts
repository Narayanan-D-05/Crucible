/** Reads a topic from a Hedera mirror node (public REST, no auth). Joins chunked messages. */
export interface HcsRecord {
  sequence: number;
  consensusNs: bigint;       // consensus timestamp in nanoseconds since epoch
  payer: string;
  runningHash: string;
  bytes: Uint8Array;
}

export const MIRROR_TESTNET = "https://testnet.mirrornode.hedera.com";

const tsToNs = (ts: string): bigint => {
  const [s, n = "0"] = ts.split(".");
  return BigInt(s) * 1_000_000_000n + BigInt(n.padEnd(9, "0"));
};

export async function fetchTopic(topicId: string, base = MIRROR_TESTNET, limit = 100, maxPages = 1000): Promise<HcsRecord[]> {
  const out: any[] = [];
  let url: string | null = `${base}/api/v1/topics/${topicId}/messages?limit=${limit}&order=asc`;
  for (let page = 0; url && page < maxPages; page++) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`mirror ${res.status} for ${url}`);
    const body: any = await res.json();
    out.push(...body.messages);
    url = body.links?.next ? base + body.links.next : null;
  }
  // join chunks: group by initial transaction id, order by chunk number
  const groups = new Map<string, any[]>();
  const records: { key: string; m: any }[] = [];
  for (const m of out) {
    const ci = m.chunk_info;
    if (!ci || ci.total <= 1) { records.push({ key: `s${m.sequence_number}`, m }); continue; }
    const k = `${ci.initial_transaction_id.account_id}@${ci.initial_transaction_id.transaction_valid_start}`;
    if (!groups.has(k)) { groups.set(k, []); records.push({ key: k, m }); }
    groups.get(k)!.push(m);
  }
  const result: HcsRecord[] = [];
  for (const { key, m } of records) {
    let parts = [m];
    if (groups.has(key)) {
      parts = groups.get(key)!.sort((a, b) => a.chunk_info.number - b.chunk_info.number);
      if (parts.length !== parts[0].chunk_info.total) continue; // incomplete message: skip
    }
    const last = parts[parts.length - 1];
    result.push({
      sequence: last.sequence_number,
      consensusNs: tsToNs(last.consensus_timestamp),
      payer: m.payer_account_id,
      runningHash: last.running_hash,
      bytes: Buffer.concat(parts.map((p) => Buffer.from(p.message, "base64"))),
    });
  }
  return result.sort((a, b) => a.sequence - b.sequence);
}
