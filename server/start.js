// Launcher: pins the chain to Hedera testnet before any module reads it, then runs the TypeScript server.
process.env.CHAIN = "hedera";
process.env.TS_NODE_TRANSPILE_ONLY = "1";
require("ts-node").register({ transpileOnly: true });
require("./index.ts");
