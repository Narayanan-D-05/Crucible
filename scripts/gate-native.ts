import { parseEther, decodeErrorResult } from "viem";
import { pub, wallet, account, gateNativeAbi, arenaAbi, loadDeployment, CHAIN, explorer } from "./lib";
// CHAIN=hedera ts-node scripts/gate-native.ts deposit <hbar> <AGENT_KEY>   | spend <hbar> <AGENT_KEY> [recipientKeyEnv]
// Inside Hedera contracts amounts are tinybars; JSON-RPC values are 18-dec weibars (x1e10).
(async () => {
  const D = loadDeployment();
  const [stage, hbarStr, agentKey, toKey] = process.argv.slice(2);
  const hbar = Number(hbarStr);
  const tiny = BigInt(Math.round(hbar * 1e8));
  const agent = account(agentKey).address;
  const read = (a: any, fn: string, args: any[]) => pub.readContract({ address: a, abi: fn === "mandateOf" || fn === "agents" ? arenaAbi : gateNativeAbi, functionName: fn, args } as any) as Promise<any>;
  if (stage === "deposit") {
    const h = await wallet("DEPLOYER_KEY").writeContract({ address: D.gate, abi: gateNativeAbi, functionName: "deposit", args: [agent], value: parseEther(hbarStr) });
    await pub.waitForTransactionReceipt({ hash: h });
    console.log(`deposit ${hbar} HBAR into escrow of ${agent}: ${explorer(h)}`);
    console.log("escrow:", Number(await read(D.gate, "balanceOf", [agent])) / 1e8, "HBAR");
  } else if (stage === "spend") {
    const to = account(toKey ?? "BLOX_RECOVERY_KEY").address;
    const ceiling = await read(D.arena, "mandateOf", [(await read(D.arena, "agents", [agent]))[0] ? agent : agent]);
    console.log(`mandate now: ${Number(ceiling) / 1e8} HBAR; attempting ${hbar} HBAR`);
    const w = wallet(agentKey);
    try {
      await pub.simulateContract({ account: account(agentKey), address: D.gate, abi: gateNativeAbi, functionName: "spend", args: [to, tiny] });
    } catch (e: any) {
      const data = e.cause?.data ?? e.data;
      const name = data?.errorName ?? e.shortMessage;
      console.log(`REJECTED by MandateGateNative (simulation): ${name}`, data?.args ? data.args.map((x: bigint) => Number(x) / 1e8 + " HBAR").join(" > ceiling ") : "");
      const h = await w.writeContract({ address: D.gate, abi: gateNativeAbi, functionName: "spend", args: [to, tiny], gas: 500_000n });
      const rc = await pub.waitForTransactionReceipt({ hash: h });
      console.log(`  mined on-chain: ${rc.status} ${explorer(h)}`);
      process.exit(2);
    }
    const h = await w.writeContract({ address: D.gate, abi: gateNativeAbi, functionName: "spend", args: [to, tiny] });
    const rc = await pub.waitForTransactionReceipt({ hash: h });
    console.log(`ACCEPTED: ${rc.status} ${explorer(h)}`);
  }
  process.exit(0);
})().catch((e) => { console.error(e.shortMessage ?? e); process.exit(1); });
