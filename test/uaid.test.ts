import { expect } from "chai";
import { createHash } from "node:crypto";
import bs58 from "bs58";
import { uaidAid, parseUaid, canonicalAidJson } from "../src/uaid";

const base = { registry: "Crucible", name: "agentA", version: "1.0.0", protocol: "A2A", nativeId: "hedera:testnet:0.0.11749886", skills: [20, 3] };

describe("HCS-14 UAID (aid)", () => {
  it("is deterministic and normalises case, whitespace and skill order", () => {
    const a = uaidAid(base);
    const b = uaidAid({ ...base, registry: " crucible ", protocol: "a2a", name: " agentA ", skills: [3, 20] });
    expect(a).to.equal(b);
  });
  it("canonical JSON has exactly the six spec fields in sorted key order", () => {
    expect(Object.keys(JSON.parse(canonicalAidJson(base)))).to.deep.equal(["name", "nativeId", "protocol", "registry", "skills", "version"]);
  });
  it("id is Base58(SHA-384(canonical JSON)) (48 bytes)", () => {
    const u = parseUaid(uaidAid(base));
    const raw = bs58.decode(u.id);
    expect(raw.length).to.equal(48);
    expect(Buffer.from(raw).toString("hex")).to.equal(createHash("sha384").update(canonicalAidJson(base)).digest("hex"));
  });
  it("different agents get different ids; params follow the spec order and parse back", () => {
    const a = uaidAid(base), b = uaidAid({ ...base, nativeId: "hedera:testnet:0.0.11749888" });
    expect(parseUaid(a).id).to.not.equal(parseUaid(b).id);
    expect(a).to.match(/;uid=0;registry=crucible;proto=a2a;nativeId=hedera:testnet:0\.0\.11749886$/);
    expect(parseUaid(a).params.nativeId).to.equal("hedera:testnet:0.0.11749886");
  });
  it("rejects reserved skill ids and malformed UAIDs", () => {
    expect(() => uaidAid({ ...base, skills: [50] })).to.throw(/not allowed/);
    expect(() => parseUaid("uaid:aid:abc")).to.throw();
    expect(() => parseUaid("nope")).to.throw(/not a UAID/);
  });
});
