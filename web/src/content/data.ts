// Real values captured from the live deployments on 2026-12-06: the arena on Hedera testnet, the ENS names on Ethereum Sepolia. Every link resolves.
export const SEP = "https://sepolia.etherscan.io";
export const HASH = "https://hashscan.io/testnet";

export const contracts = {
  hedera: {
    arena: "0xa98b078ce0caa811a636cc4c9ef3f1fc61c7bd05",
    gate: "0x57b2ac108311d36c9c5e3b8ca1348fc95a1b8030",
  },
  topic: "0.0.11744925",
  ensParent: "crucibleagents.eth",
};

export const tx = {
  // ENS lives on Ethereum Sepolia: these are the name-side transactions
  ens: {
    allow: `${SEP}/tx/0xff3675948b8d3df6710ca5f3489b091be83ab2acaf016e1888929f77e410ac3c`,
    deny: `${SEP}/tx/0x3e6fa9fe78bd19632438ee80e52589a1138e05de07044c0b66541eb65730ebf6`,
    linkA: `${SEP}/tx/0x373199d25232b89b13da8c354fb1592c0b926a91d10459e64066f28d11834e00`,
    publishA: `${SEP}/tx/0x1849b8bea8351b1aef65152dfc1151ef43cedf1db8de94b2b0b5fbbf79cb1e99`,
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

// Hedera arena after its first live round (outcome YES, HBAR/USD). The columns on the landing stage show these.
export const hederaRatings = { A: 2491, B: 2400, C: 0 };
