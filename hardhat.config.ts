import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
dotenv.config();

const norm = (k?: string) => (k ? (k.startsWith("0x") ? k : "0x" + k) : undefined);
const SEPOLIA_RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";

const config: HardhatUserConfig = {
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
  networks: {
    hardhat: process.env.FORK ? { forking: { url: SEPOLIA_RPC }, blockGasLimit: 200_000_000, allowUnlimitedContractSize: false } : {},
    sepolia: { url: SEPOLIA_RPC, accounts: norm(process.env.DEPLOYER_KEY) ? [norm(process.env.DEPLOYER_KEY)!] : [] },
  },
  mocha: { timeout: 600000 },
};
export default config;
