import { pub, wallet, account, arenaAbi, loadDeployment, explorer } from "./lib";
// Usage: ts-node scripts/bind-account.ts <AGENT_KEY_ENV_NAME>  -> agent rebinds its governed account to the Bloxchain account
(async () => {
  const D: any = loadDeployment();
  const who = process.argv[2] ?? "AGENT_A_KEY";
  const h = await wallet(who).writeContract({ address: D.arena, abi: arenaAbi, functionName: "setAccount", args: [D.bloxAccount] });
  await pub.waitForTransactionReceipt({ hash: h });
  console.log("setAccount", explorer(h));
  const ag: any = await pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "agents", args: [account(who).address] });
  console.log("agent", account(who).address, "account =", ag[1], "rating", ag[2]);
  process.exit(0);
})().catch((e) => { console.error(e.shortMessage || e); process.exit(1); });
