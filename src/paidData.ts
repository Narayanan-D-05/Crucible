import { x402Client } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { PrivateKey } from "@hiero-ledger/sdk";
import { MIRROR_TESTNET } from "./mirror";

/** A purchase an agent made with its OWN Hedera account, from an x402 service. */
export interface Purchase<T> {
  data: T;
  paidTinybar: bigint;
  payTo: string;
  settlementTx: string;
  service: string;
}

export interface VolQuote {
  pair: string;
  price: number;
  change1hPct: number;
  volatility1hAnnualised: number;
  source: string;
  seller?: string;
}

/** The agent's Hedera account is the one whose alias is its EVM address (created when it was first funded). */
export async function hederaAccountOf(evmAddress: string, mirror = MIRROR_TESTNET): Promise<string> {
  const r = await fetch(`${mirror}/api/v1/accounts/${evmAddress}`);
  if (!r.ok) throw new Error(`no Hedera account for ${evmAddress} (status ${r.status})`);
  return ((await r.json()) as any).account as string;
}

/**
 * Buys a price + volatility snapshot from an x402 service that accepts HBAR on hedera:testnet (by default the Crucible data desk,
 * `src/dataDesk.ts`, served by the live server).
 * The payment is a real Hedera transfer signed by the agent's key; the facilitator pays the network fee.
 */
export async function buyVolatility(opts: {
  accountId: string;
  /** ECDSA private key (hex). For an EVM-funded account this is the same key as the agent's EVM key. */
  privateKeyHex: string;
  pair?: string;
  baseUrl?: string;
  maxTinybar?: bigint;
}): Promise<Purchase<VolQuote>> {
  const pair = opts.pair ?? "HBAR-USD";
  const base = opts.baseUrl ?? "http://localhost:4022/desk";
  const max = opts.maxTinybar ?? 2_000_000n; // hard cap: never pay more than 0.02 HBAR per call
  const signer = createClientHederaSigner(opts.accountId, PrivateKey.fromStringECDSA(opts.privateKeyHex.replace(/^0x/, "")), { network: "hedera:testnet" });
  const client = new x402Client().register("hedera:testnet", new ExactHederaScheme(signer));
  (client as any).setSpendControls?.({ allowedAssets: [{ network: "hedera:testnet", asset: "0.0.0", maxAmountPerPayment: max.toString() }] });
  const pay = wrapFetchWithPayment(fetch, client);

  const url = `${base}/quote/${pair}`;
  const res = await pay(url);
  if (!res.ok) throw new Error(`paid request failed: ${res.status} ${await res.text()}`);
  const settleHdr = res.headers.get("payment-response");
  if (!settleHdr) throw new Error("service returned 200 without a PAYMENT-RESPONSE settlement header");
  const settle = JSON.parse(Buffer.from(settleHdr, "base64").toString());
  if (!settle.success) throw new Error(`settlement failed: ${settle.errorReason ?? "unknown"}`);
  const data = (await res.json()) as VolQuote;
  if (typeof data.volatility1hAnnualised !== "number" || typeof data.price !== "number") throw new Error("unexpected quote shape");
  // Authoritative amount: what the settlement transaction actually moved from the agent's account on Hedera.
  const { paid, payTo } = await settledTransfer(settle.transaction, opts.accountId);
  return { data, paidTinybar: paid, payTo, settlementTx: settle.transaction, service: url };
}

/** Hedera tx id "0.0.7@1796.5" -> mirror id "0.0.7-1796-5"; returns what `fromAccount` paid and the main recipient. */
export async function settledTransfer(txId: string, fromAccount: string, mirror = MIRROR_TESTNET): Promise<{ paid: bigint; payTo: string }> {
  const [payer, ts] = txId.split("@");
  const [sec, nano] = ts.split(".");
  const id = `${payer}-${sec}-${nano}`;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`${mirror}/api/v1/transactions/${id}`);
    if (r.ok) {
      const t = ((await r.json()) as any).transactions?.[0];
      const out = t?.transfers?.find((x: any) => x.account === fromAccount && x.amount < 0);
      if (out) {
        const to = t.transfers.filter((x: any) => x.amount > 0 && x.account !== payer).sort((a: any, b: any) => b.amount - a.amount)[0];
        return { paid: BigInt(-out.amount), payTo: to?.account ?? "" };
      }
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`settlement ${txId} not visible on the mirror node after 60s`);
}
