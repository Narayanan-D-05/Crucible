import { createApp } from "../src/api";
import { env, loadDeployment } from "./lib";
// The paid rating API for the Hedera arena. PORT and X402_* come from the environment (.env locally).
// Set SEPOLIA_RPC_URL so ratings can be looked up by ENS name.
const D: any = loadDeployment();
const app = createApp({
  rpcUrl: env.HEDERA_RPC_URL || "https://testnet.hashio.io/api", arena: D.arena, topicId: D.topicId,
  payTo: env.X402_MERCHANT_ID, priceTinybar: env.X402_PRICE_TINYBAR || "100000",
  facilitatorUrl: env.X402_FACILITATOR_URL || "https://api.testnet.blocky402.com",
  ensRpcUrl: env.SEPOLIA_RPC_URL,
});
const port = Number(process.env.PORT || env.PORT || 4021);
app.listen(port, () => console.log(`crucible api on :${port}  arena ${D.arena}  pay -> ${env.X402_MERCHANT_ID}`));
