// Funds throwaway wallets from DEPLOYER_KEY on Sepolia. Usage: node scripts/fund.js <ethAmountEach>
const root = process.cwd();
const req = require("module").createRequire(root + "/package.json");
const env = req("dotenv").parse(require("fs").readFileSync(root + "/.env"));
const { privateKeyToAccount } = req("viem/accounts");
const { createPublicClient, createWalletClient, http, parseEther, formatEther } = req("viem");
const { sepolia } = req("viem/chains");
const norm = (k) => (k.startsWith("0x") ? k : "0x" + k);
(async () => {
  const amt = parseEther(process.argv[2] || "0.01");
  const deployer = privateKeyToAccount(norm(env.DEPLOYER_KEY));
  const pub = createPublicClient({ chain: sepolia, transport: http(env.SEPOLIA_RPC_URL) });
  const wal = createWalletClient({ account: deployer, chain: sepolia, transport: http(env.SEPOLIA_RPC_URL) });
  for (const n of ["AGENT_A_KEY","AGENT_B_KEY","AGENT_C_KEY","BLOX_OWNER_KEY","BLOX_BROADCASTER_KEY","BLOX_RECOVERY_KEY"]) {
    const to = privateKeyToAccount(norm(env[n])).address;
    if ((await pub.getBalance({ address: to })) >= amt) { console.log(n, "already funded"); continue; }
    const hash = await wal.sendTransaction({ to, value: amt });
    await pub.waitForTransactionReceipt({ hash });
    console.log(n, to, "+", formatEther(amt), "ETH", hash);
  }
  console.log("deployer left:", formatEther(await pub.getBalance({ address: deployer.address })), "ETH");
})();
