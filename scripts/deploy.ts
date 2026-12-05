import * as fs from "node:fs";
import {
  pub, wallet, account, arenaAbi, arenaBytecode, gateNativeAbi, gateNativeBytecode, DEPLOY_FILE, CHAIN, env, setEnv, explorer,
} from "./lib";
import { HcsWriter } from "../src/hcs";

// Deploys the arena (tinybar-denominated tiers: 1 / 5 / 25 HBAR) and the native-HBAR gate on Hedera testnet, and creates the audit topic.
(async () => {
  const w = wallet("DEPLOYER_KEY");
  const op = account("DEPLOYER_KEY").address;
  const unit = 100_000_000n; // tinybars per HBAR
  const tiers = [1n * unit, 5n * unit, 25n * unit];

  const h1 = await w.deployContract({
    abi: arenaAbi, bytecode: arenaBytecode,
    args: [op, [0n, 1500n, 4000n], tiers, 2, -1000n],
    gas: 6_000_000n,
  });
  const r1 = await pub.waitForTransactionReceipt({ hash: h1 });
  console.log("CrucibleArena", r1.contractAddress, explorer(h1));

  const h2 = await w.deployContract({ abi: gateNativeAbi, bytecode: gateNativeBytecode, args: [r1.contractAddress!], gas: 3_000_000n });
  const r2 = await pub.waitForTransactionReceipt({ hash: h2 });
  console.log("MandateGateNative", r2.contractAddress, explorer(h2));

  const hcs = new HcsWriter("testnet", env.HEDERA_ACCOUNT_ID, env.HEDERA_PRIVATE_KEY);
  const topicId = env.HCS_TOPIC_ID || (await hcs.createTopic("crucible audit log v1"));
  hcs.close();
  if (!env.HCS_TOPIC_ID) setEnv("HCS_TOPIC_ID", topicId);
  console.log("HCS topic    ", topicId, `https://hashscan.io/testnet/topic/${topicId}`);

  fs.mkdirSync("deployments", { recursive: true });
  fs.writeFileSync(DEPLOY_FILE, JSON.stringify({ chain: CHAIN, arena: r1.contractAddress, gate: r2.contractAddress, topicId, operator: op, blockNumber: Number(r1.blockNumber) }, null, 2));
  process.exit(0);
})().catch((e) => { console.error(e.shortMessage ?? e); process.exit(1); });
