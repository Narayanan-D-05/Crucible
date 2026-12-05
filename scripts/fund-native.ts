import { parseEther, formatEther } from "viem";
import { pub, wallet, account, CHAIN, explorer } from "./lib";
// Usage: CHAIN=hedera ts-node scripts/fund-native.ts <amountEach> KEY_ENV...   (value is 18-dec over JSON-RPC)
(async () => {
  const amt = parseEther(process.argv[2]);
  const w = wallet("DEPLOYER_KEY");
  console.log(CHAIN, "deployer balance before", formatEther(await pub.getBalance({ address: account("DEPLOYER_KEY").address })));
  for (const k of process.argv.slice(3)) {
    const to = account(k).address;
    if ((await pub.getBalance({ address: to })) >= amt) { console.log(k, "already funded"); continue; }
    const h = await w.sendTransaction({ to, value: amt });
    await pub.waitForTransactionReceipt({ hash: h });
    console.log(k, to, "+", formatEther(amt), explorer(h));
  }
  console.log("deployer balance after", formatEther(await pub.getBalance({ address: account("DEPLOYER_KEY").address })));
  process.exit(0);
})().catch((e) => { console.error(e.shortMessage ?? e); process.exit(1); });
