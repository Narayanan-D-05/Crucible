import * as fs from "node:fs";
import { type Hex } from "viem";
import { pub, wallet, account, arenaAbi, feedAbi, FEED, FEED_NAME, CHAIN, FEE_CONTRACT, FEE_TX_VALUE, loadDeployment, env, sleep, explorer } from "./lib";
import { HcsWriter } from "../src/hcs";
import { fetchTopic } from "../src/mirror";
import { commitmentOf, newNonce, reasoningHash } from "../src/commitment";
import { volatilityForecaster, momentumForecaster, coinForecaster, purchasedVolForecaster, type Obs } from "../src/forecast";
import { buyVolatility, hederaAccountOf } from "../src/paidData";
import { verifyAgent, formatReport } from "../src/verify";

const COMMIT_SEC = Number(process.env.COMMIT_SEC || 150), REVEAL_SEC = Number(process.env.REVEAL_SEC || 150);
const MANDATE_UNIT = CHAIN === "hedera" ? 1e8 : 1e6, MANDATE_LABEL = CHAIN === "hedera" ? "HBAR" : "USD";
const now = () => Math.floor(Date.now() / 1000);
const D = loadDeployment();
const STATE = "deployments/round-state.json";
const saveState = (st: any) => fs.writeFileSync(STATE, JSON.stringify(st, null, 2));
const hcs = new HcsWriter("testnet", env.HEDERA_ACCOUNT_ID, env.HEDERA_PRIVATE_KEY);

const read = (fn: string, args: any[] = []) => pub.readContract({ address: D.arena, abi: arenaAbi, functionName: fn, args }) as Promise<any>;
async function send(who: string, fn: string, args: any[], value = 0n) {
  const w = wallet(who);
  const hash = await w.writeContract({ address: D.arena, abi: arenaAbi, functionName: fn, args, value });
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`${fn} reverted`);
  console.log(`  ${who} ${fn} ${explorer(hash)}`);
  return rc;
}
async function history(n = 40): Promise<Obs[]> {
  const [id] = await pub.readContract({ address: FEED, abi: feedAbi, functionName: "latestRoundData" });
  const ids = Array.from({ length: n }, (_, i) => id - BigInt(n - 1 - i));
  const rows = await Promise.all(ids.map((r) => pub.readContract({ address: FEED, abi: feedAbi, functionName: "getRoundData", args: [r] })));
  return rows.map((r) => ({ t: Number(r[3]), price: Number(r[1]) / 1e8 }));
}

(async () => {
  const agents = [
    { key: "AGENT_A_KEY", name: "agentA", model: "vol" },
    { key: "AGENT_B_KEY", name: "agentB", model: "momentum" },
    { key: "AGENT_C_KEY", name: "agentC", model: "coin" },
  ];
  console.log("arena", D.arena, "topic", D.topicId);

  for (const a of agents) {
    const addr = account(a.key).address;
    const st = (await read("agents", [addr]))[0];
    if (st === 0) {
      await send(a.key, "register", [addr, `hedera:testnet:${env.HEDERA_ACCOUNT_ID}/evm:${addr}`, `${a.name.toLowerCase()}.crucibleagents.eth`]);
    }
  }

  if (process.env.REGISTER_ONLY) { hcs.close(); console.log("registered; REGISTER_ONLY set, exiting"); process.exit(0); }

  // ---- resume from disk if this arena already has an in-flight round (nonces must never live only in memory)
  let st: any = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : null;
  if (st && (st.done || st.arena.toLowerCase() !== D.arena.toLowerCase())) st = null;
  if (!st) {
    const obs = await history();
    const spot = obs[obs.length - 1].price;
    // strike in feed units at 4-decimal precision (HBAR trades near $0.05, so whole dollars would be useless)
    const strike = BigInt(Math.round(spot * Number(process.env.STRIKE_FACTOR || 1) * 1e4)) * 10_000n;
    const strikeUsd = Number(strike) / 1e8;
    const t0 = now();
    const commitDeadline = t0 + COMMIT_SEC + 60, revealDeadline = commitDeadline + REVEAL_SEC, resolveAt = revealDeadline;
    const horizon = resolveAt - t0;
    const q = `Will Chainlink ${FEED_NAME} (${CHAIN}) be >= $${strikeUsd} on its first update at/after ${new Date(resolveAt * 1000).toISOString()}?`;
    await send("DEPLOYER_KEY", "createRound", [q, FEED, strike, BigInt(commitDeadline), BigInt(revealDeadline), BigInt(resolveAt), FEE_CONTRACT]);
    const roundId: bigint = await read("roundCount");
    console.log(`round ${roundId}: ${q}`);
    // decide + persist (including nonce) BEFORE any commit is sent
    const decisions: any[] = [];
    for (const a of agents) {
      const addr = account(a.key).address as Hex;
      let f;
      if (a.model === "vol" && process.env.PAID_DATA) {
        // the agent spends its OWN money on an input: a third-party x402 volatility quote, paid from its Hedera account
        const key = env[a.key];
        const buy = await buyVolatility({ accountId: await hederaAccountOf(addr), privateKeyHex: key.startsWith("0x") ? key : "0x" + key });
        console.log(`  ${a.name} BOUGHT vol ${buy.data.volatility1hAnnualised} for ${buy.paidTinybar} tinybar -> ${buy.payTo}, tx ${buy.settlementTx}`);
        f = purchasedVolForecaster(obs[obs.length - 1].price, strikeUsd, horizon, buy.data.volatility1hAnnualised,
          `${buy.data.seller ?? "oracle7"} ${buy.service}; paid ${buy.paidTinybar} tinybar from the agent's own account; settlement ${buy.settlementTx}`);
        const hcsLedger = new HcsWriter("testnet", env.HEDERA_ACCOUNT_ID, env.HEDERA_PRIVATE_KEY);
        const m = await hcsLedger.postLedger(D.topicId, { v: 1, t: "ledger", kind: "cost", agent: addr, counterparty: buy.payTo,
          amountTinybar: buy.paidTinybar.toString(), tx: buy.settlementTx, memo: "x402 volatility quote" });
        hcsLedger.close();
        console.log(`  ledger cost posted to HCS seq ${m.sequence}`);
      } else {
        f = a.model === "vol" ? volatilityForecaster(obs, strikeUsd, horizon)
          : a.model === "momentum" ? momentumForecaster(obs, strikeUsd) : coinForecaster();
      }
      decisions.push({ key: a.key, name: a.name, agent: addr, probBps: f.probBps, reasoning: f.reasoning, nonce: newNonce(), committed: false, revealed: false });
    }
    st = { arena: D.arena, roundId: roundId.toString(), commitDeadline, revealDeadline, resolveAt, decisions };
    saveState(st);
  } else console.log(`resuming round ${st.roundId} from ${STATE}`);

  const roundId = BigInt(st.roundId);
  const { commitDeadline, resolveAt } = st;
  // wait on CHAIN time: the next block's timestamp is what the contract will see
  const waitUntil = async (ts: number) => { for (;;) { const b = await pub.getBlock(); if (Number(b.timestamp) >= ts + 1) return; await sleep(4000); } };
  const plays: any[] = [];
  for (const x of st.decisions) {
    const d = { roundId, agent: x.agent as Hex, probBps: x.probBps, reasoning: x.reasoning, nonce: x.nonce as Hex };
    plays.push({ a: { key: x.key, name: x.name }, d, x });
    if (x.committed) continue;
    const commitment = commitmentOf(d);
    await send(x.key, "commit", [roundId, commitment], FEE_TX_VALUE);
    const m = await hcs.post(D.topicId, { v: 1, t: "commit", round: roundId.toString(), agent: x.agent, commitment });
    x.committed = true; saveState(st);
    console.log(`  ${x.name} p(YES)=${x.probBps}bps committed; HCS seq ${m.sequence}`);
  }

  // ---- reveal window
  await waitUntil(commitDeadline);
  for (const { a, d, x } of plays) {
    if (x.revealed) continue;
    const e: any = await read("entries", [roundId, d.agent]);
    if (e[1]) { x.revealed = true; saveState(st); continue; }                    // already revealed on chain
    if (Number((await pub.getBlock()).timestamp) >= st.revealDeadline) { console.log(`  ${a.name} missed the reveal window: scored as unrevealed`); continue; }
    await send(a.key, "reveal", [roundId, d.probBps, reasoningHash(d.reasoning), d.nonce]);
    const m = await hcs.post(D.topicId, { v: 1, t: "reveal", round: roundId.toString(), agent: d.agent, probBps: d.probBps, reasoning: d.reasoning, nonce: d.nonce });
    x.revealed = true; saveState(st);
    console.log(`  ${a.name} revealed; HCS seq ${m.sequence}`);
  }

  // ---- resolve: first Chainlink round updated at/after resolveAt (feed heartbeat can be up to 1h)
  await waitUntil(resolveAt);
  console.log("waiting for Chainlink update at/after resolveAt ...");
  let feedRound: bigint | null = null;
  while (feedRound === null) {
    const [id, , , upd] = await pub.readContract({ address: FEED, abi: feedAbi, functionName: "latestRoundData" });
    if (Number(upd) >= resolveAt) {
      let r = id;
      for (;;) {
        const prev = await pub.readContract({ address: FEED, abi: feedAbi, functionName: "getRoundData", args: [r - 1n] });
        if (Number(prev[3]) < resolveAt) break;
        r -= 1n;
      }
      feedRound = r;
    } else await sleep(20000);
  }
  await send("DEPLOYER_KEY", "resolve", [roundId, feedRound]);
  const rd = await read("rounds", [roundId]);
  console.log(`resolved: outcome=${rd[8] ? "YES" : "NO"} answer=${Number(rd[9]) / 1e8} feedRound=${feedRound}`);

  for (const { d } of plays) await send("DEPLOYER_KEY", "settle", [roundId, d.agent]);

  console.log("\n=== ratings & mandates (on-chain) ===");
  for (const { a, d } of plays) {
    const ag = await read("agents", [d.agent]);
    console.log(`${a.name} ${d.agent} rating=${ag[2]} rounds=${ag[3]} mandate=${Number(await read("mandateOf", [d.agent])) / MANDATE_UNIT} ${MANDATE_LABEL}`);
  }

  await sleep(8000);
  const records = await fetchTopic(D.topicId);
  console.log("\n=== verify from public data (HCS mirror + chain) ===");
  for (const { d } of plays) console.log(formatReport(await verifyAgent({ client: pub as any, arena: D.arena, agent: d.agent, records })), "\n");
  st.done = true; saveState(st);
  hcs.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
