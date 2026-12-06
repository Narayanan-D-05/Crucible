import { pub, wallet, account, arenaAbi, feedAbi, FEED, loadDeployment, sleep, explorer } from "../scripts/lib";

const ZERO32 = "0x" + "0".repeat(64);
const KEYS = ["AGENT_A_KEY", "AGENT_B_KEY", "AGENT_C_KEY"];

/** Resolves (once Chainlink has published after the deadline) and settles a round. Permissionless on-chain: anyone can do this. */
export async function finishRound(roundId: bigint, log: (m: string) => void = console.log) {
  const D = loadDeployment();
  const read = (fn: string, args: any[]) => pub.readContract({ address: D.arena, abi: arenaAbi, functionName: fn, args } as any) as Promise<any>;
  const r = await read("rounds", [roundId]);
  const resolveAt = Number(r[5]);
  if (!r[7]) {
    for (;;) {
      const [id, , , upd] = await pub.readContract({ address: FEED, abi: feedAbi, functionName: "latestRoundData" });
      if (Number(upd) >= resolveAt) {
        let k = id;
        for (;;) { const prev = await pub.readContract({ address: FEED, abi: feedAbi, functionName: "getRoundData", args: [k - 1n] }); if (Number(prev[3]) < resolveAt) break; k -= 1n; }
        const h = await wallet("DEPLOYER_KEY").writeContract({ address: D.arena, abi: arenaAbi, functionName: "resolve", args: [roundId, k] } as any);
        await pub.waitForTransactionReceipt({ hash: h });
        log(`round ${roundId} resolved with feed round ${k} ${explorer(h)}`);
        break;
      }
      log(`round ${roundId}: waiting for a Chainlink update after the deadline ...`);
      await sleep(15000);
    }
  } else log(`round ${roundId} already resolved`);
  for (const k of KEYS) {
    const a = account(k).address;
    const e = await read("entries", [roundId, a]);
    if (e[0] === ZERO32 || e[2]) continue;
    const h = await wallet("DEPLOYER_KEY").writeContract({ address: D.arena, abi: arenaAbi, functionName: "settle", args: [roundId, a] } as any);
    await pub.waitForTransactionReceipt({ hash: h });
    log(`round ${roundId}: ${k} settled, rating now ${Number((await read("agents", [a]))[2])} ${explorer(h)}`);
  }
}

/**
 * Called when the server starts. A restart (a deploy, or a host that sleeps) wipes a running round from memory, so any recent round
 * that was left unresolved is finished here. Only rounds where EVERY committed agent had already revealed are touched: a round cut
 * off before the reveals stays pending, so a restart can never cost an agent the unrevealed penalty for a reveal it never got to make.
 */
export async function recoverStranded(log: (m: string) => void = console.log) {
  const D = loadDeployment();
  const n = (await pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "roundCount" })) as bigint;
  for (let id = n; id > 0n && id > n - 5n; id--) {
    const r: any = await pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "rounds", args: [id] });
    if (r[7]) continue; // already resolved
    const entries = await Promise.all(KEYS.map((k) => pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "entries", args: [id, account(k).address] }) as Promise<any>));
    const played = entries.filter((e) => e[0] !== ZERO32);
    if (played.length === 0) continue;               // nobody entered: nothing to settle
    if (played.some((e) => !e[1])) { log(`round ${id}: left pending (an agent committed but never revealed)`); continue; }
    log(`round ${id}: stranded after a restart, finishing it`);
    await finishRound(id, log);
  }
}
