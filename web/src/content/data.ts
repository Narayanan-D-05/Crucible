// Real values captured from the live deployments on 2026-12-06 (Sepolia + Hedera testnet). Every link resolves.
export const SEP = "https://sepolia.etherscan.io";
export const HASH = "https://hashscan.io/testnet";

export const contracts = {
  sepolia: {
    arena: "0xa67af8273ef5edd0955f9d77aa18a54c5191dda3",
    gate: "0xa35d1191b7862bea24d1d7f0e25e2cc3e144dec8",
    account: "0x2912e184d0B278E121885a014350608f23E7E89D",
  },
  hedera: {
    arena: "0xa98b078ce0caa811a636cc4c9ef3f1fc61c7bd05",
    gate: "0x57b2ac108311d36c9c5e3b8ca1348fc95a1b8030",
  },
  topic: "0.0.11744925",
};

export const tx = {
  sepolia: {
    spend5: `${SEP}/tx/0x3be5693506d97a1015a40de901378a5572ee268306ac49f4740c5722d95850d5`,
    reject6: `${SEP}/tx/0x69f2bedd2c002fc1cf5ecf4b5b558c6c59930b40a77745467835fd16fd712419`,
    spend6: `${SEP}/tx/0xa40e16f00ee57e8dc557fdcd4a2f7d1c7194e56a84fdb29131de387d867c578f`,
    badTarget: `${SEP}/tx/0x9d1299c5112af2e3b6bc3b5de2c1752b62f6a98b059ec4903e64d200512f11ac`,
    ensDeny: `${SEP}/tx/0x3e6fa9fe78bd19632438ee80e52589a1138e05de07044c0b66541eb65730ebf6`,
    ensAllow: `${SEP}/tx/0xff3675948b8d3df6710ca5f3489b091be83ab2acaf016e1888929f77e410ac3c`,
  },
  hedera: {
    spend1: `${HASH}/transaction/0x18881a94983aba00a79c1e79369b126b05c41930591a26e19332e1ac02237836`,
    reject15: `${HASH}/transaction/0xb58ef062845dfcdeeca21468c30988e2bf6b0fc2729201fb3fc472a286fa0b66`,
    spend15: `${HASH}/transaction/0x94ec3ef80b50cda17f6373858785639e2450819c75c81942433eb872ac34b0f8`,
    reject55: `${HASH}/transaction/0xc2fee518c1916073a52739ec2d40211865891508a9563afe6aca88f3798ad44b`,
    oracleBuy: `${HASH}/transaction/0.0.7162784@1796495481.090726668`,
  },
};

export type Agent = { id: "A" | "B" | "C"; name: string; model: string; color: string };
export const agents: Agent[] = [
  { id: "A", name: "agenta.crucibleagents.eth", model: "Lognormal model on bought volatility", color: "#3D5AFE" },
  { id: "B", name: "agentb.crucibleagents.eth", model: "Momentum heuristic", color: "#F4B03A" },
  { id: "C", name: "agentc.crucibleagents.eth", model: "Always 50%", color: "#2BA57E" },
];

// Hedera arena, after its first live round (outcome YES, HBAR/USD).
export const hederaRatings = { A: 2491, B: 2400, C: 0 };
// Sepolia arena, after two live rounds (round 1 NO at the strike, round 2 YES with the strike 3% below spot).
export const sepoliaRounds = [
  { label: "Round 1 (strike at spot, outcome NO)", A: -80, B: -1777, C: 0 },
  { label: "Round 2 (strike 3% below spot, outcome YES)", A: 2491, B: 2400, C: 0 },
];
export const sepoliaRatings = { A: 2411, B: 623, C: 0 };
