import { createHash } from "node:crypto";
import bs58 from "bs58";

/**
 * HCS-14 Universal Agent ID (UAID), "uaid:aid" form, built from the spec text (Draft):
 *   id = Base58( SHA-384( canonical JSON of exactly { registry, name, version, protocol, nativeId, skills } ) )
 *   uaid = "uaid:aid:{id};uid={uid};registry={registry};proto={protocol};nativeId={nativeId}"
 * Normalisation per spec: lowercase registry and protocol, trim strings, sort skills ascending, keys sorted.
 * NOTE: the spec is Draft and its published test vectors are placeholders, so this is verified for determinism and
 * structure, not against a reference implementation's output.
 */
export interface UaidInput {
  registry: string;
  name: string;
  version: string;
  protocol: string;
  /** CAIP-10 style: "hedera:testnet:0.0.123" or "eip155:296:0x..." */
  nativeId: string;
  skills: number[];
  uid?: string;
}

export function canonicalAidJson(i: UaidInput): string {
  for (const s of i.skills) if (!Number.isInteger(s) || s < 0 || (s >= 40 && s <= 99)) throw new Error(`skill id ${s} not allowed (accepted: 0-39, 100+)`);
  const o = {
    name: i.name.trim(),
    nativeId: i.nativeId.trim(),
    protocol: i.protocol.trim().toLowerCase(),
    registry: i.registry.trim().toLowerCase(),
    skills: [...i.skills].sort((a, b) => a - b),
    version: i.version.trim(),
  };
  return JSON.stringify(o); // keys are already in sorted order
}

export function uaidAid(i: UaidInput): string {
  const id = bs58.encode(createHash("sha384").update(canonicalAidJson(i), "utf8").digest());
  const registry = i.registry.trim().toLowerCase(), proto = i.protocol.trim().toLowerCase();
  return `uaid:aid:${id};uid=${i.uid ?? "0"};registry=${registry};proto=${proto};nativeId=${i.nativeId.trim()}`;
}

export function parseUaid(u: string): { target: "aid" | "did"; id: string; params: Record<string, string> } {
  const m = /^uaid:(aid|did):([^;]+)((?:;[^;=]+=[^;]*)*)$/.exec(u);
  if (!m) throw new Error("not a UAID");
  const params: Record<string, string> = {};
  for (const kv of m[3].split(";").filter(Boolean)) { const [k, ...v] = kv.split("="); params[k] = v.join("="); }
  if (params.uid === undefined) throw new Error("uid parameter is required");
  return { target: m[1] as "aid" | "did", id: m[2], params };
}
