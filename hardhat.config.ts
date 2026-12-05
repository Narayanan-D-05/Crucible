import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
dotenv.config();

const norm = (k?: string) => (k ? (k.startsWith("0x") ? k : "0x" + k) : undefined);

const config: HardhatUserConfig = {
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
  networks: {
  },
  mocha: { timeout: 600000 },
};
export default config;
