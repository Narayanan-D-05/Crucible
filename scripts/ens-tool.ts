import { linkToHedera, publishRating, verifyIdentity, pruneFromArena, loadEns, etherscan } from "../src/ens";
// ENS <-> Hedera maintenance. Usage:
//   ts-node scripts/ens-tool.ts link              re-point every name's ENSIP-25 record at the Hedera registry entry
//   ts-node scripts/ens-tool.ts publish           write each agent's Hedera rating, ceiling and status into its ENS records
//   ts-node scripts/ens-tool.ts verify [name]     check ENS <-> Hedera in both directions
//   ts-node scripts/ens-tool.ts prune [label] [--drill]   unregister names of agents the Hedera arena pruned
const OLD_SEPOLIA_KEY = (id: string) => `agent-registration[0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e][${id}]`;
(async () => {
  const [cmd, arg] = process.argv.slice(2);
  const s = loadEns();
  if (cmd === "link") {
    const old: Record<string, string> = { agenta: "11817", agentb: "11818", agentc: "11819" };
    for (const label of Object.keys(s.ensAgents)) { const h = await linkToHedera(label, OLD_SEPOLIA_KEY(old[label])); console.log(`${label}: ENSIP-25 now points at Hedera #${s.ensAgents[label].erc8004!.agentId}`, etherscan(h)); }
  } else if (cmd === "publish") {
    for (const label of Object.keys(s.ensAgents)) { const r = await publishRating(label); console.log(`${label}: published rating ${r.view.rating}, ceiling ${r.view.ceilingHbar} HBAR, ${r.view.status}`, etherscan(r.hash)); }
  } else if (cmd === "verify") {
    for (const label of arg ? [arg] : Object.keys(s.ensAgents)) {
      const r = await verifyIdentity(label);
      console.log(`${r.name}: ${r.ok ? "VERIFIED" : "NOT VERIFIED"}`);
      r.checks.forEach((c) => console.log(`   [${c.ok ? "PASS" : "FAIL"}] ${c.name}  (${c.detail})`));
    }
  } else if (cmd === "prune") {
    const res = await pruneFromArena({ only: arg && !arg.startsWith("--") ? arg : undefined, drill: process.argv.includes("--drill") });
    res.forEach((r) => console.log(`${r.label}: arena=${r.arena} -> ${r.action}`, r.tx ?? ""));
  } else console.log("usage: ts-node scripts/ens-tool.ts <link|publish|verify|prune>");
  process.exit(0);
})().catch((e) => { console.error(e.shortMessage ?? e); process.exit(1); });
