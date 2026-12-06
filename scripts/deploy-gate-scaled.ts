import * as fs from "node:fs";
import { pub, wallet, gateScaledAbi, gateScaledBytecode, DEPLOY_FILE, loadDeployment, explorer } from "./lib";
// Deploys the rating-scaled spending gate on Hedera testnet and makes it the gate the live server uses.
// Top tier keeps its arena ceiling; above it the ceiling grows 5 HBAR per 1,000 rating points, up to 100 HBAR (all in tinybars).
(async () => {
  const D = loadDeployment() as any;
  const STEP = 5n * 100_000_000n, PER_STEP = 1000n, CAP = 100n * 100_000_000n;
  const h = await wallet("DEPLOYER_KEY").deployContract({ abi: gateScaledAbi, bytecode: gateScaledBytecode, args: [D.arena, STEP, PER_STEP, CAP], gas: 3_000_000n } as any);
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log("MandateGateScaled", rc.contractAddress, explorer(h));
  const next = { ...D, gateV1: D.gate, gate: rc.contractAddress, gateScaled: { stepHbar: 5, ratingPerStep: 1000, capHbar: 100 } };
  fs.writeFileSync(DEPLOY_FILE, JSON.stringify(next, null, 2));
  const ceil = (await pub.readContract({ address: rc.contractAddress!, abi: gateScaledAbi, functionName: "ceilingOf", args: [D.erc8004.agenta.owner] })) as bigint;
  console.log("Quant's ceiling through the new gate:", Number(ceil) / 1e8, "HBAR");
  process.exit(0);
})().catch((e) => { console.error(e.shortMessage ?? e); process.exit(1); });
