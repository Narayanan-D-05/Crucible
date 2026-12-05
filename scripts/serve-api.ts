import { defineChain } from "viem";
import { createApp } from "../src/api";
import { env, loadDeployment, CHAIN } from "./lib";
// CHAIN=hedera|sepolia selects which arena the API reads. PORT/X402_* come from the environment (.env locally).
const D: any = loadDeployment();
const hederaRpc = env.HEDERA_RPC_URL || "https://testnet.hashio.io/api";
const hedera = defineChain({ id: 296, name: "Hedera Testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: [hederaRpc] } } });
const app = createApp({
  chain: CHAIN === "hedera" ? hedera : undefined,
  rpcUrl: CHAIN === "hedera" ? hederaRpc : env.SEPOLIA_RPC_URL, arena: D.arena, topicId: D.topicId,
  payTo: env.X402_MERCHANT_ID, priceTinybar: env.X402_PRICE_TINYBAR || "100000",
  facilitatorUrl: env.X402_FACILITATOR_URL || "https://api.testnet.blocky402.com",
});
const port = Number(process.env.PORT || env.PORT || 4021);
app.listen(port, () => console.log(`crucible api (${CHAIN}) on :${port}  arena ${D.arena}  pay -> ${env.X402_MERCHANT_ID}`));
