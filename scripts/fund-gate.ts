import { parseAbi, formatUnits } from "viem";
import { pub, wallet, account, gateAbi, loadDeployment, USDC_SEPOLIA, explorer } from "./lib";
// Usage: ts-node scripts/fund-gate.ts <usdc>   Deposits USDC from the deployer into the Gate escrow of the governed account.
(async () => {
  const D: any = loadDeployment();
  const amt = BigInt(Math.round(Number(process.argv[2] ?? "20") * 1e6));
  const w = wallet("DEPLOYER_KEY");
  const erc20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
  const h1 = await w.writeContract({ address: USDC_SEPOLIA, abi: erc20, functionName: "approve", args: [D.gate, amt] });
  await pub.waitForTransactionReceipt({ hash: h1 });
  console.log("approve", explorer(h1));
  const h2 = await w.writeContract({ address: D.gate, abi: gateAbi, functionName: "deposit", args: [D.bloxAccount, amt] });
  await pub.waitForTransactionReceipt({ hash: h2 });
  console.log("deposit", explorer(h2));
  const bal = await pub.readContract({ address: D.gate, abi: gateAbi, functionName: "balanceOf", args: [D.bloxAccount] }) as bigint;
  console.log("gate escrow for", D.bloxAccount, "=", formatUnits(bal, 6), "USDC");
  process.exit(0);
})().catch((e) => { console.error(e.shortMessage || e); process.exit(1); });
