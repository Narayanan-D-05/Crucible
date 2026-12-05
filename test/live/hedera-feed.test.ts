import { expect } from "chai";
import { createPublicClient, defineChain, http, parseAbi } from "viem";

// Real Chainlink HBAR/USD feed on Hedera testnet. Verifies the assumptions CrucibleArena.resolve() relies on.
const FEED = "0x59bC155EB6c6C415fE43255aF66EcF0523c92B4a";
const hedera = defineChain({ id: 296, name: "Hedera Testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: ["https://testnet.hashio.io/api"] } } });
const abi = parseAbi([
  "function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)",
  "function getRoundData(uint80) view returns (uint80,int256,uint256,uint256,uint80)",
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
]);

describe("real Chainlink HBAR/USD feed on Hedera testnet", function () {
  this.timeout(120000);
  it("is an AggregatorV3 feed with adjacent rounds in one phase, positive answers and recent data", async () => {
    const c = createPublicClient({ chain: hedera, transport: http(undefined, { timeout: 30_000, retryCount: 4 }) });
    expect(await c.readContract({ address: FEED, abi, functionName: "description" })).to.equal("HBAR / USD");
    expect(await c.readContract({ address: FEED, abi, functionName: "decimals" })).to.equal(8);
    const [id, answer, , updatedAt] = await c.readContract({ address: FEED, abi, functionName: "latestRoundData" });
    expect(answer > 0n).to.equal(true);
    expect(BigInt(id) & 0xffffffffffffffffn).to.be.greaterThan(1n);
    const [pid, , , prevUpdated] = await c.readContract({ address: FEED, abi, functionName: "getRoundData", args: [id - 1n] });
    expect(pid).to.equal(id - 1n);
    expect(prevUpdated < updatedAt).to.equal(true);
    expect(Math.floor(Date.now() / 1000) - Number(updatedAt)).to.be.lessThan(2 * 3600); // updated within the last two hours
  });
});
