/**
 * LIVE: ENS (Ethereum Sepolia) and Hedera agree about each agent. The name resolves on Ethereum, its ENSIP-25 record points at the
 * agent's ERC-8004 entry on Hedera, that entry is owned by the same key and points back at the name, and the rating published
 * to ENS matches the Hedera arena. Reads only; skipped (never stubbed) when the deployment files are absent.
 */
import { expect } from "chai";
import * as fs from "node:fs";
import { verifyIdentity, ensip25Key, erc7930, REGISTRY_8004, HEDERA_CHAIN_ID } from "../../src/ens";

const ready = fs.existsSync("deployments/ens.json") && fs.existsSync("deployments/hedera.json");

(ready ? describe : describe.skip)("ENS <-> Hedera identity (live)", function () {
  this.timeout(180000);
  const ens = ready ? JSON.parse(fs.readFileSync("deployments/ens.json", "utf8")) : { ensAgents: {} };

  it("ERC-7930 encoding of the Hedera registry matches the ENSIP-25 format", () => {
    expect(erc7930(HEDERA_CHAIN_ID, REGISTRY_8004)).to.equal("0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e");
    expect(erc7930(11155111, REGISTRY_8004).startsWith("0x0001000003aa36a714")).to.equal(true);
    expect(ensip25Key(390)).to.equal(`agent-registration[${erc7930(296, REGISTRY_8004)}][390]`);
  });

  for (const label of ["agenta", "agentb", "agentc"]) {
    it(`${label}: every cross-check between ENS and Hedera passes`, async () => {
      if (!ens.ensAgents[label]) return; // pruned names are legitimately absent
      const r = await verifyIdentity(label);
      const failed = r.checks.filter((c) => !c.ok).map((c) => `${c.name} (${c.detail})`);
      expect(failed, failed.join("; ")).to.deep.equal([]);
      expect(r.address?.toLowerCase()).to.equal(ens.ensAgents[label].agent.toLowerCase());
    });
  }

  it("an unknown name is rejected rather than trusted", async () => {
    const r = await verifyIdentity("nobody.crucibleagents.eth");
    expect(r.ok).to.equal(false);
  });
});
