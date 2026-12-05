import { expect } from "chai";
import { createPublicClient, http, parseAbi } from "viem";
import { sepolia } from "viem/chains";

// Real Sepolia Chainlink ETH/USD feed. Verifies the assumptions CrucibleArena.resolve() relies on.
const FEED = "0x694AA1769357215DE4FAC081bf1f309aDC325306";
const abi = parseAbi([
  "function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)",
  "function getRoundData(uint80) view returns (uint80,int256,uint256,uint256,uint80)",
  "function decimals() view returns (uint8)",
]);

describe("real Sepolia Chainlink ETH/USD feed", () => {
  it("rounds are adjacent (id-1 exists, strictly older) inside one phase; answers positive", async () => {
    const c = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });
    const [id, answer, , updatedAt] = await c.readContract({ address: FEED, abi, functionName: "latestRoundData" });
    expect(answer > 0n).to.equal(true);
    expect(BigInt(id) & 0xffffffffffffffffn).to.be.greaterThan(1n);
    const [pid, , , prevUpdated] = await c.readContract({ address: FEED, abi, functionName: "getRoundData", args: [id - 1n] });
    expect(pid).to.equal(id - 1n);
    expect(prevUpdated < updatedAt).to.equal(true);
    expect(await c.readContract({ address: FEED, abi, functionName: "decimals" })).to.equal(8);
  });
});
