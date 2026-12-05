import { createHash, randomBytes } from "node:crypto";
import { encodePacked, hexToBytes, bytesToHex, type Hex } from "viem";

export const sha256Hex = (data: Uint8Array | string): Hex =>
  ("0x" + createHash("sha256").update(typeof data === "string" ? Buffer.from(data, "utf8") : data).digest("hex")) as Hex;

export interface Decision {
  roundId: bigint;
  agent: Hex;        // agent EOA address
  probBps: number;   // P(YES) in basis points, 0..10000
  reasoning: string; // full reasoning text (published on HCS at reveal)
  nonce: Hex;        // 32 bytes
}

export const newNonce = (): Hex => bytesToHex(randomBytes(32));
export const reasoningHash = (reasoning: string): Hex => sha256Hex(reasoning);

/** sha256(abi.encodePacked(uint256 roundId, address agent, uint16 probBps, bytes32 reasoningHash, bytes32 nonce)) */
export function commitmentOf(d: Decision): Hex {
  if (!Number.isInteger(d.probBps) || d.probBps < 0 || d.probBps > 10000) throw new Error("probBps out of range");
  if (hexToBytes(d.nonce).length !== 32) throw new Error("nonce must be 32 bytes");
  const packed = encodePacked(
    ["uint256", "address", "uint16", "bytes32", "bytes32"],
    [d.roundId, d.agent, d.probBps, reasoningHash(d.reasoning), d.nonce],
  );
  return sha256Hex(hexToBytes(packed));
}
