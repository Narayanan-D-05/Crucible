import { Client, PrivateKey, AccountCreateTransaction, Hbar, AccountId } from "@hiero-ledger/sdk";
import { env, setEnv } from "./lib";
// Creates a merchant (receives x402 payments) and a payer (customer) on Hedera testnet, funded from HEDERA_ACCOUNT_ID.
(async () => {
  const c = Client.forTestnet().setOperator(AccountId.fromString(env.HEDERA_ACCOUNT_ID), PrivateKey.fromStringECDSA(env.HEDERA_PRIVATE_KEY));
  const make = async (hbar: number) => {
    const key = PrivateKey.generateECDSA();
    const r = await (await new AccountCreateTransaction().setKeyWithoutAlias(key.publicKey).setInitialBalance(new Hbar(hbar)).execute(c)).getReceipt(c);
    return { id: r.accountId!.toString(), key: "0x" + key.toStringRaw() };
  };
  if (!env.X402_MERCHANT_ID) { const m = await make(0.1); setEnv("X402_MERCHANT_ID", m.id); setEnv("X402_MERCHANT_KEY", m.key); console.log("merchant", m.id); }
  if (!env.X402_PAYER_ID) { const p = await make(0.02); setEnv("X402_PAYER_ID", p.id); setEnv("X402_PAYER_KEY", p.key); console.log("payer   ", p.id); }
  c.close(); process.exit(0);
})().catch((e) => { console.error(e.message ?? e); process.exit(1); });
