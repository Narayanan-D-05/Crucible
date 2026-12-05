import * as fs from "node:fs";
import * as path from "node:path";
import { parse } from "dotenv";
import { createPublicClient, createWalletClient, http, parseAbi, defineChain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import arenaArt from "../artifacts/contracts/CrucibleArena.sol/CrucibleArena.json";
import gateArt from "../artifacts/contracts/MandateGate.sol/MandateGate.json";
import gateNativeArt from "../artifacts/contracts/MandateGateNative.sol/MandateGateNative.json";

export const ROOT = path.resolve(__dirname, "..");
export const ENV_PATH = path.join(ROOT, ".env");
export const env = parse(fs.readFileSync(ENV_PATH));
export const norm = (k: string) => ((k.startsWith("0x") ? k : "0x" + k) as Hex);
// On Hedera the funded operator is the HEDERA_PRIVATE_KEY account (ECDSA), so it plays the DEPLOYER_KEY role there.
export const account = (name: string) =>
  privateKeyToAccount(norm(process.env.CHAIN === "hedera" && name === "DEPLOYER_KEY" ? env.HEDERA_PRIVATE_KEY : env[name]));
export const arenaAbi = arenaArt.abi as any;
export const gateAbi = gateArt.abi as any;
export const arenaBytecode = arenaArt.bytecode as Hex;
export const gateBytecode = gateArt.bytecode as Hex;
export const gateNativeAbi = gateNativeArt.abi as any;
export const gateNativeBytecode = gateNativeArt.bytecode as Hex;

// CHAIN=sepolia (default) | hedera. Same contracts, same scripts.
export const CHAIN = (process.env.CHAIN || "sepolia") as "sepolia" | "hedera";
const hederaRpc = env.HEDERA_RPC_URL || "https://testnet.hashio.io/api";
const hederaTestnet = defineChain({
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: [hederaRpc] } },
});
const chain = CHAIN === "hedera" ? hederaTestnet : sepolia;
const rpcUrl = CHAIN === "hedera" ? hederaRpc : env.SEPOLIA_RPC_URL;
// public RPCs (Hashio especially) drop or stall requests now and then: allow a longer timeout and several retries
const transport = () => http(rpcUrl, { timeout: 30_000, retryCount: 5, retryDelay: 700 });
export const pub = createPublicClient({ chain, transport: transport() });
export const wallet = (name: string) => createWalletClient({ account: account(name), chain, transport: transport() });

// Chainlink feeds. Both verified on-chain: AggregatorV3, adjacent rounds. Sepolia ETH/USD, Hedera testnet HBAR/USD.
export const FEED: Hex = CHAIN === "hedera" ? "0x59bC155EB6c6C415fE43255aF66EcF0523c92B4a" : "0x694AA1769357215DE4FAC081bf1f309aDC325306";
export const FEED_NAME = CHAIN === "hedera" ? "HBAR/USD" : "ETH/USD";
// Entry fee. Inside Hedera contracts msg.value is TINYBARS (1e-8 HBAR); over JSON-RPC the value is 18-decimal weibars (x1e10).
export const FEE_CONTRACT = CHAIN === "hedera" ? 1_000_000n : 1_000_000_000_000_000n; // 0.01 HBAR | 0.001 ETH
export const FEE_TX_VALUE = CHAIN === "hedera" ? FEE_CONTRACT * 10_000_000_000n : FEE_CONTRACT;

export const USDC_SEPOLIA: Hex = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"; // Circle USDC, Sepolia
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
export const explorer = (h: string) =>
  CHAIN === "hedera" ? `https://hashscan.io/testnet/transaction/${h}` : `https://sepolia.etherscan.io/tx/${h}`;
