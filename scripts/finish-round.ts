import { finishRound } from "../server/recover";
// Resolves and settles a round whose operator process stopped early. Permissionless on-chain: anyone can do this.
// Usage: CHAIN=hedera ts-node scripts/finish-round.ts <roundId>
finishRound(BigInt(process.argv[2])).then(() => process.exit(0)).catch((e) => { console.error(e.shortMessage ?? e); process.exit(1); });
