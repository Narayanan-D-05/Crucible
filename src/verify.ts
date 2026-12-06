import { createPublicClient, type Hex, type PublicClient } from "viem";
import arenaArtifact from "../artifacts/contracts/CrucibleArena.sol/CrucibleArena.json";
import { fetchTopic, type HcsRecord } from "./mirror";
import { decodeMsg, type CommitMsg, type RevealMsg } from "./messages";
import { commitmentOf, reasoningHash } from "./commitment";
import { skillOf, UNREVEALED_SKILL } from "./scoring";

const abi = arenaArtifact.abi as any;
const NS = 1_000_000_000n;

export interface Check { name: string; ok: boolean; detail?: string }
/** `counted` is false for a round that was never resolved: it cannot affect any rating, so it is listed but does not decide the verdict. */
export interface RoundReport { roundId: bigint; checks: Check[]; skill: bigint | null; counted: boolean }
export interface VerifyReport { agent: Hex; rounds: RoundReport[]; recomputedRating: bigint; onChainRating: bigint; ok: boolean }

/** Recomputes an agent's rating from (a) the HCS audit topic and (b) chain state, and compares to arena.rating. */
export async function verifyAgent(opts: {
  client: PublicClient; arena: Hex; agent: Hex; records: HcsRecord[];
}): Promise<VerifyReport> {
  const { client, arena, agent, records } = opts;
  const read = (fn: string, args: any[]) => client.readContract({ address: arena, abi, functionName: fn, args }) as Promise<any>;
  const lc = agent.toLowerCase();
  const onChain = await read("agents", [agent]);
  const onChainRating: bigint = onChain[2];
  const roundCount: bigint = await read("roundCount", []);

  const commits = new Map<string, { m: CommitMsg; r: HcsRecord }[]>();
  const reveals = new Map<string, { m: RevealMsg; r: HcsRecord }[]>();
  for (const r of records) {
    const m = decodeMsg(r.bytes);
    if (!m || m.agent.toLowerCase() !== lc) continue;
    const bucket = m.t === "commit" ? commits : reveals;
    if (!bucket.has(m.round)) bucket.set(m.round, []);
    (bucket.get(m.round)! as any[]).push({ m, r });
  }

  const rounds: RoundReport[] = [];
  let recomputed = 0n;
  for (let id = 1n; id <= roundCount; id++) {
    const entry = await read("entries", [id, agent]);
    const [commitment, revealed, settled, probBps, rHash] = entry;
    if (commitment === "0x" + "0".repeat(64)) continue; // agent did not play
    const round = await read("rounds", [id]);
    const commitDeadline = BigInt(round[3]), resolveAt = BigInt(round[5]);
    const resolved: boolean = round[7], outcome: boolean = round[8];
    const checks: Check[] = [];
    const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });

    // 1. HCS commit message equal to the on-chain commitment, consensus time before the commit deadline.
    const c = (commits.get(id.toString()) ?? []).find((x) => x.m.commitment.toLowerCase() === commitment.toLowerCase());
    add("hcs commit matches on-chain commitment", !!c);
    if (c) add("hcs commit consensus time < commit deadline", c.r.consensusNs < commitDeadline * NS, `${c.r.consensusNs} vs ${commitDeadline * NS}`);

    // 2. Reveal: first HCS reveal that actually hashes to the commitment.
    const rv = (reveals.get(id.toString()) ?? []).find((x) =>
      commitmentOf({ roundId: id, agent, probBps: x.m.probBps, reasoning: x.m.reasoning, nonce: x.m.nonce }).toLowerCase() === commitment.toLowerCase());
    if (revealed) {
      add("hcs reveal recomputes to commitment", !!rv);
      if (rv) {
        add("reveal probability equals on-chain", rv.m.probBps === Number(probBps));
        add("reasoning hash equals on-chain", reasoningHash(rv.m.reasoning).toLowerCase() === rHash.toLowerCase());
        add("reveal not published before commit deadline (no leak)", rv.r.consensusNs >= commitDeadline * NS);
        add("reveal published before oracle resolution time", rv.r.consensusNs < resolveAt * NS);
        if (c) add("reveal after commit on HCS", rv.r.sequence > c.r.sequence);
      }
    } else add("unrevealed on-chain", true, "scored as worst-case");

    // 3. Score.
    let skill: bigint | null = null;
    if (!resolved) add("round resolved", false, "pending");
    else {
      skill = revealed ? skillOf(probBps, outcome) : UNREVEALED_SKILL;
      if (settled) recomputed += skill;
      else add("settled on-chain", false, "not yet settled; excluded from rating");
    }
    rounds.push({ roundId: id, checks, skill, counted: resolved });
  }
  const ok = recomputed === onChainRating && rounds.filter((r) => r.counted).every((r) => r.checks.filter((c) => c.name !== "settled on-chain" && c.name !== "round resolved").every((c) => c.ok));
  return { agent, rounds, recomputedRating: recomputed, onChainRating, ok };
}

export async function verifyFromNetwork(o: { rpcUrl: string; arena: Hex; agent: Hex; topicId: string; mirror?: string }) {
  const client = createPublicClient({ transport: (await import("viem")).http(o.rpcUrl) }) as PublicClient;
  return verifyAgent({ client, arena: o.arena, agent: o.agent, records: await fetchTopic(o.topicId, o.mirror) });
}

export function formatReport(r: VerifyReport): string {
  const lines = [`agent ${r.agent}`];
  for (const rr of r.rounds) {
    lines.push(`  round ${rr.roundId}  skill=${rr.skill ?? "n/a"}`);
    for (const c of rr.checks) lines.push(`    [${c.ok ? "PASS" : "FAIL"}] ${c.name}${c.detail ? "  (" + c.detail + ")" : ""}`);
  }
  lines.push(`recomputed rating = ${r.recomputedRating}, on-chain rating = ${r.onChainRating}  =>  ${r.ok ? "VERIFIED" : "MISMATCH"}`);
  return lines.join("\n");
}
