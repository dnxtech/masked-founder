// The smallest public proof on BSC testnet: deploy, 8 demo founders create a token and enrol, and a fresh address
// gets a raise opened by zero-knowledge proof. It stops there, so no 2.5 tBNB raise is needed.
//
//   node scripts/live-proof.ts                              dry run on a local fork; prints the cost. Sends nothing.
//   DEPLOYER_KEY=0x... node scripts/live-proof.ts --send    sends real testnet transactions from that key
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, formatEther, http, parseEther, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { POOL_PORTAL, POOL_TAX_TOKEN_IMPL, mineSalt } from "../lib/flap.ts";
import {
  factoryAbi, portalAbi, proveFounder, registryAbi, type LaunchConfig,
} from "../lib/protocol.ts";
import { FORK_SOURCE, startFork, throwaway, type Actor } from "./lib/fork.ts";
import { openRaise } from "./lib/relayer.ts";
import { PARAMS, founderIdentity, seed, type Ctx } from "./lib/world.ts";

const send = process.argv.includes("--send");
const fork = send ? undefined : await startFork();
const publicClient = fork?.publicClient ?? createPublicClient({ chain: bscTestnet, transport: http(FORK_SOURCE) });
const rpc = fork?.url ?? FORK_SOURCE;
if ((await publicClient.getChainId()) !== 97) throw new Error("this script only runs against BSC testnet (97)");

function actor(privateKey: Hex): Actor {
  const account = privateKeyToAccount(privateKey);
  return { privateKey, account, wallet: createWalletClient({ account, chain: bscTestnet, transport: http(rpc) }) };
}

// The real chain's price, not the fork's.
const gasPrice = await createPublicClient({ chain: bscTestnet, transport: http(FORK_SOURCE) }).getGasPrice();
// Founders are funded at what the target chain will actually charge them (a fork's fee differs from testnet's).
const FOUNDER_GAS = 6_000_000n;
const { maxFeePerGas } = await publicClient.estimateFeesPerGas();
const perFounder = PARAMS.firstBuy + FOUNDER_GAS * maxFeePerGas;

let deployer: Actor;
if (send) {
  if (!process.env.DEPLOYER_KEY) throw new Error("--send needs DEPLOYER_KEY");
  deployer = actor(process.env.DEPLOYER_KEY as Hex);
} else {
  deployer = await throwaway(fork!);
}

const ctx: Ctx = { publicClient, gas: 0n };
const keys = Array.from({ length: 8 }, () => generatePrivateKey());
if (send) {
  // Kept so the leftover test BNB in the demo wallets is not lost. `.env*` is gitignored.
  writeFileSync(new URL("../.env.live-proof", import.meta.url), `FOUNDER_KEYS=${keys.join(",")}\n`, { mode: 0o600 });
}
const founders = keys.map(actor);
for (const founder of founders) {
  const hash = await deployer.wallet.sendTransaction({ to: founder.account.address, value: perFounder });
  ctx.gas += (await publicClient.waitForTransactionReceipt({ hash })).gasUsed;
}

const world = await seed(ctx, deployer, founders, 8, "demo founders: rebuild from TokenCreated logs");
console.log("contracts", { semaphore: world.semaphore, registry: world.registry, factory: world.factory });
console.log("list built from block", world.firstBlock.toString());

const identity = await founderIdentity(founders[3], world.registry);
const block = await publicClient.getBlock();
const config: LaunchConfig = {
  name: "Second Act", symbol: "ACT2", meta: "bafkreig4y5nwb4izyilbbmiydumvkld446d4k7j4ohg3x3q2lfel3fo4yq",
  salt: mineSalt(POOL_PORTAL, POOL_TAX_TOKEN_IMPL, toHex(randomBytes(16))).salt,
  targetRaise: PARAMS.minTarget, saleDuration: 86_400n, openBy: block.timestamp + 3600n,
  payout: privateKeyToAccount(generatePrivateKey()).address,
};
const view = { address: world.registry, abi: registryAbi } as const;
const proof = await proveFounder(
  identity,
  await publicClient.readContract({ ...view, functionName: "allLeaves" }),
  await publicClient.readContract({ address: world.factory, abi: factoryAbi, functionName: "messageFor", args: [config] }),
  await publicClient.readContract({ ...view, functionName: "SCOPE" }),
  {
    wasm: fileURLToPath(new URL("../web/public/zk/semaphore-16.wasm", import.meta.url)),
    zkey: fileURLToPath(new URL("../web/public/zk/semaphore-16.zkey", import.meta.url)),
  },
);
const opened = await openRaise({ publicClient, actor: deployer, factory: world.factory, port: 0 }, config, proof);
ctx.gas += opened.gasUsed;
console.log("raise opened", opened.launcher, "tx", opened.hash);

const fee = await publicClient.readContract({ address: POOL_PORTAL, abi: portalAbi, functionName: "SALT_LOCK_FEE" });
const firstBuys = PARAMS.firstBuy * 8n;
const spent = ctx.gas * gasPrice + firstBuys + fee;
console.log(`
${send ? "Sent on BSC testnet" : "DRY RUN on a local fork: nothing was sent"}
  gas              ${ctx.gas}  at ${Number(gasPrice) / 1e9} gwei = ${formatEther(ctx.gas * gasPrice)} tBNB
  8 first buys     ${formatEther(firstBuys)} tBNB
  salt-lock fee    ${formatEther(fee)} tBNB
  spent            ${formatEther(spent)} tBNB
  have in wallet   about ${formatEther(8n * FOUNDER_GAS * gasPrice * 2n + spent + parseEther("0.002"))} tBNB (founder gas is prepaid with headroom)`);
fork?.stop();
process.exit(0);
