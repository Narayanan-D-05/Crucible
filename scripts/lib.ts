import * as fs from "node:fs";
import * as path from "node:path";
import { parse } from "dotenv";
import { createPublicClient, createWalletClient, http, parseAbi, defineChain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import arenaArt from "../artifacts/contracts/CrucibleArena.sol/CrucibleArena.json";
import gateNativeArt from "../artifacts/contracts/MandateGateNative.sol/MandateGateNative.json";
import gateScaledArt from "../artifacts/contracts/MandateGateScaled.sol/MandateGateScaled.json";

export const ROOT = path.resolve(__dirname, "..");
export const ENV_PATH = path.join(ROOT, ".env");
// .env locally; in a container the same names come from the host environment (the file is never baked into the image)
export const env: Record<string, string> = { ...(process.env as Record<string, string>), ...(fs.existsSync(ENV_PATH) ? parse(fs.readFileSync(ENV_PATH)) : {}) };
export const norm = (k: string) => ((k.startsWith("0x") ? k : "0x" + k) as Hex);
// On Hedera the funded operator is the HEDERA_PRIVATE_KEY account (ECDSA), so it plays the DEPLOYER_KEY role there.
export const account = (name: string) =>
  privateKeyToAccount(norm(name === "DEPLOYER_KEY" ? env.HEDERA_PRIVATE_KEY : env[name]));
export const arenaAbi = arenaArt.abi as any;
export const arenaBytecode = arenaArt.bytecode as Hex;
export const gateNativeAbi = gateNativeArt.abi as any;
export const gateNativeBytecode = gateNativeArt.bytecode as Hex;
export const gateScaledAbi = gateScaledArt.abi as any;
export const gateScaledBytecode = gateScaledArt.bytecode as Hex;

// Crucible runs on Hedera testnet. (ENS, the one Ethereum-side piece, lives in src/ens.ts with its own clients.)
export const CHAIN = "hedera" as const;
const hederaRpc = env.HEDERA_RPC_URL || "https://testnet.hashio.io/api";
const hederaTestnet = defineChain({
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: [hederaRpc] } },
});
const chain = hederaTestnet;
const rpcUrl = hederaRpc;
// public RPCs (Hashio especially) drop or stall requests now and then: allow a longer timeout and several retries
const transport = () => http(rpcUrl, { timeout: 30_000, retryCount: 5, retryDelay: 700 });
export const pub = createPublicClient({ chain, transport: transport() });
export const wallet = (name: string) => createWalletClient({ account: account(name), chain, transport: transport() });

// Chainlink HBAR/USD on Hedera testnet: verified on-chain to be an AggregatorV3 feed with adjacent rounds.
export const FEED: Hex = "0x59bC155EB6c6C415fE43255aF66EcF0523c92B4a";
export const FEED_NAME = "HBAR/USD";
// Entry fee. Inside Hedera contracts msg.value is TINYBARS (1e-8 HBAR); over JSON-RPC the value is 18-decimal weibars (x1e10).
export const FEE_CONTRACT = 1_000_000n; // 0.01 HBAR, in tinybars
export const FEE_TX_VALUE = FEE_CONTRACT * 10_000_000_000n;

export const feedAbi = parseAbi([
  "function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)",
  "function getRoundData(uint80) view returns (uint80,int256,uint256,uint256,uint80)",
]);

export const DEPLOY_FILE = path.join(ROOT, "deployments", `${CHAIN}.json`);
export const loadDeployment = () => JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8")) as { arena: Hex; gate: Hex; topicId: string; blockNumber: number };

export function setEnv(key: string, value: string) {
  let s = fs.readFileSync(ENV_PATH, "utf8");
  s = new RegExp(`^${key}=.*$`, "m").test(s) ? s.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${value}`) : s + `\n${key}=${value}\n`;
  fs.writeFileSync(ENV_PATH, s);
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const explorer = (h: string) => `https://hashscan.io/testnet/transaction/${h}`;
