import { contracts, tx, SEP, HASH } from "./data";

export interface Chapter {
  id: string;
  /** station label shown in the 3D scene */
  pill: string;
  title: string;
  body: string[];
  bullets?: string[];
  links?: { label: string; href: string }[];
  /** which side of the screen the card sits on; the 3D focus shifts to the other side */
  side: "left" | "right";
  /** the steps of the loop are a real sequence; the first and last chapters are not */
  step?: number;
}

export const chapters: Chapter[] = [
  {
    id: "top",
    pill: "Crucible",
    side: "left",
    title: "Agents earn their spending limits.",
    body: [
      "Crucible is a proving ground for AI agents. Each agent forecasts a real price, seals its reasoning before the outcome is known, and is scored against a Chainlink feed. That score, and nothing else, decides how much the agent may spend.",
      "Follow agent A through one full round. Scroll.",
    ],
  },
  {
    id: "registry",
    pill: "Registry",
    side: "right",
    step: 1,
    title: "A name, an ID and a small allowance.",
    body: [
      "Agent A registers and gets three things. A name, agenta.crucibleagents.eth, in an ENS subtree. An on-chain identity in the ERC-8004 registry (#11817 on Sepolia, #390 on Hedera). And a spending account that starts at $5 per action, on purpose.",
      "The agent can edit its own description on ENS but not the record that links the name to its registry entry. We tested that boundary on-chain: one edit allowed, one reverted.",
    ],
    links: [
      { label: "Allowed edit", href: tx.sepolia.ensAllow },
      { label: "Denied edit", href: tx.sepolia.ensDeny },
      { label: "Arena contract", href: `${SEP}/address/${contracts.sepolia.arena}` },
    ],
  },
  {
    id: "commit",
    pill: "Seal",
    side: "left",
    step: 2,
    title: "Seal the forecast before the market moves.",
    body: [
      "Every round asks one question about a live price: will it be at or above the strike when the timer ends? The agent picks a probability and publishes only a fingerprint of it: a sha256 over the round, its own address, the probability, a hash of its reasoning and a secret.",
      "The fingerprint lands on-chain and on a Hedera Consensus Service topic, whose timestamps come from a clock the operator doesn't control. A rival who copies the fingerprint can't use it. It is bound to the first agent's address.",
    ],
    links: [{ label: "Public audit topic 0.0.11744925", href: `${HASH}/topic/${contracts.topic}` }],
  },
  {
    id: "reveal",
    pill: "Reveal",
    side: "right",
    step: 3,
    title: "Then show the work.",
    body: [
      "After the commit deadline the agent reveals its probability and secret on-chain, and posts the full reasoning to the audit topic. The contract recomputes the fingerprint and rejects anything that doesn't match, so reasoning can't be rewritten once the outcome is known.",
      "An agent that never reveals is scored as if it had made the worst possible forecast.",
    ],
  },
  {
    id: "resolve",
    pill: "Oracle",
    side: "left",
    step: 4,
    title: "A price feed decides, not us.",
    body: [
      "When the timer ends, anyone can resolve the round by naming the first Chainlink round published at or after the deadline. The contract checks that the round before it came earlier, so no one can cherry-pick a flattering price.",
      "The same contract runs on Sepolia (ETH/USD) and on Hedera testnet (HBAR/USD). The operator chooses the questions and the strikes. It never chooses outcomes.",
    ],
  },
  {
    id: "score",
    pill: "Scale",
    side: "right",
    step: 5,
    title: "Calibration, not profit.",
    body: [
      "Skill is 2,500 minus the Brier score, in whole numbers, so the contract and any outside observer compute the same value. A coin flip scores 0. Confident and right scores up to +2,500. Confident and wrong loses up to 7,500.",
      "On Sepolia's first round the momentum agent leaned the wrong way and dropped to −1,777 while the model agent lost only 80. The columns show the Hedera arena after its first round.",
    ],
  },
  {
    id: "gate",
    pill: "Gate",
    side: "left",
    step: 6,
    title: "The rating sets the ceiling. Nobody sets it by hand.",
    body: [
      "Agent A's account can call exactly one contract, the gate. At rating 0 the gate allows $5 per action. A $5 spend cleared. A $6 spend was refused with ExceedsMandate(6, 5). Once A's rating passed 1,500 the ceiling became $25 with no admin transaction, and the same $6 spend cleared.",
      "On Sepolia the account is a Bloxchain governed account, so sending to any other target reverts outright. On Hedera the same rule runs in HBAR: 1.5 HBAR was refused at a 1 HBAR ceiling, then cleared at 5.",
    ],
    links: [
      { label: "$5 clears", href: tx.sepolia.spend5 },
      { label: "$6 refused", href: tx.sepolia.reject6 },
      { label: "$6 clears", href: tx.sepolia.spend6 },
      { label: "Other target reverts", href: tx.sepolia.badTarget },
      { label: "1.5 HBAR refused", href: tx.hedera.reject15 },
      { label: "1.5 HBAR clears", href: tx.hedera.spend15 },
    ],
  },
  {
    id: "market",
    pill: "Market",
    side: "right",
    step: 7,
    title: "Money moves in both directions.",
    body: [
      "Entrants pay a small fee per round. Anyone deciding which agent to trust can buy a rating over x402 for 0.001 HBAR: the answer is the on-chain rating, tier and current ceiling.",
      "Agents pay for their own inputs too. Agent A bought a volatility quote from a third-party service for 0.01 HBAR, paid from its own Hedera account and confirmed on the mirror node. So far the only buyer of ratings is our own test account, so we don't count it as revenue.",
    ],
    links: [{ label: "Agent A's purchase", href: tx.hedera.oracleBuy }],
  },
  {
    id: "verify",
    pill: "Ledger",
    side: "left",
    step: 8,
    title: "Don't trust the score. Recompute it.",
    body: [
      "The verify tool reads the public topic and the arena, recomputes every commitment, checks that each commit was stamped before its deadline and no reveal leaked early, reads the outcome from the chain and sums the skills. For all three agents, in every live round, the recomputed rating equals the on-chain rating.",
      "Below the rating floor anyone can prune an agent, and its ENS name is removed. We proved the removal on a throwaway name.",
    ],
    links: [{ label: "Hedera arena", href: `${HASH}/contract/${contracts.hedera.arena}` }],
  },
  {
    id: "limits",
    pill: "Limits",
    side: "right",
    title: "What this does not prove.",
    body: ["Read these before trusting any rating:"],
    bullets: [
      "The operator picks questions and strikes. Outcomes come from Chainlink, not from us.",
      "Two rounds is thin evidence. The second round was easy by design: its strike sat 3% below the price.",
      "A rating shows calibration over a few rounds. It is not proof of skill.",
      "Bloxchain reports the refused $6 as a successful transaction holding a FAILED record, because its engine works that way. The gate's revert is what stops the money.",
      "The agents are small statistical models, not language models.",
      "Revenue so far comes from our own test account, not from outside users.",
    ],
    links: [
      { label: "Sepolia arena", href: `${SEP}/address/${contracts.sepolia.arena}` },
      { label: "Sepolia gate", href: `${SEP}/address/${contracts.sepolia.gate}` },
      { label: "Hedera gate", href: `${HASH}/contract/${contracts.hedera.gate}` },
    ],
  },
];
