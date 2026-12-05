import { pub, wallet, account, arenaAbi, feedAbi, FEED, loadDeployment, sleep, explorer } from "./lib";
// Resolves and settles a round whose operator process stopped early. Permissionless on-chain: anyone can do this.
// Usage: CHAIN=hedera ts-node scripts/finish-round.ts <roundId>
(async () => {
  const D = loadDeployment();
  const roundId = BigInt(process.argv[2]);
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
        console.log("resolved with feed round", k.toString(), explorer(h));
        break;
      }
      console.log("waiting for a Chainlink update after the deadline ...");
      await sleep(15000);
    }
  } else console.log("already resolved");
  const rd = await read("rounds", [roundId]);
  console.log("outcome", rd[8] ? "YES" : "NO", "answer", Number(rd[9]) / 1e8);
  for (const k of ["AGENT_A_KEY", "AGENT_B_KEY", "AGENT_C_KEY"]) {
    const a = account(k).address;
    const e = await read("entries", [roundId, a]);
    if (e[0] === "0x" + "0".repeat(64) || e[2]) { console.log(k, e[2] ? "already settled" : "did not play"); continue; }
    const h = await wallet("DEPLOYER_KEY").writeContract({ address: D.arena, abi: arenaAbi, functionName: "settle", args: [roundId, a] } as any);
    await pub.waitForTransactionReceipt({ hash: h });
    const ag = await read("agents", [a]);
    console.log(k, "settled; rating now", Number(ag[2]), explorer(h));
  }
  process.exit(0);
})().catch((e) => { console.error(e.shortMessage ?? e); process.exit(1); });
