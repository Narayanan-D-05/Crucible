import { Client, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction, AccountId } from "@hiero-ledger/sdk";
import { encodeMsg, encodeLedger, type CrucibleMsg, type LedgerMsg } from "./messages";

/** Real Hedera writer. Requires a funded testnet/mainnet account; there is no offline mode. */
export class HcsWriter {
  readonly client: Client;
  constructor(network: "testnet" | "mainnet", accountId: string, privateKey: string) {
    this.client = network === "mainnet" ? Client.forMainnet() : Client.forTestnet();
    this.client.setOperator(AccountId.fromString(accountId), PrivateKey.fromStringECDSA(privateKey));
  }
  /** Public topic (no submit key): agents write their own commit/reveal; verify ignores spam. */
  async createTopic(memo = "crucible audit log v1"): Promise<string> {
    const tx = await new TopicCreateTransaction().setTopicMemo(memo).execute(this.client);
    const rc = await tx.getReceipt(this.client);
    return rc.topicId!.toString();
  }
  async post(topicId: string, msg: CrucibleMsg): Promise<{ sequence: number; txId: string }> {
    const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(encodeMsg(msg)).execute(this.client);
    const rc = await tx.getReceipt(this.client);
    return { sequence: Number(rc.topicSequenceNumber), txId: tx.transactionId.toString() };
  }
  async postLedger(topicId: string, msg: LedgerMsg): Promise<{ sequence: number; txId: string }> {
    const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(encodeLedger(msg)).execute(this.client);
    const rc = await tx.getReceipt(this.client);
    return { sequence: Number(rc.topicSequenceNumber), txId: tx.transactionId.toString() };
  }
  close() { this.client.close(); }
}
