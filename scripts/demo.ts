// SIMULATION: starts a local fork of BSC testnet, seeds it, runs the relayer and serves the page. Ctrl-C stops all of
// it. The keys written to web/public/demo.json are throwaway and only hold money on the fork.
import { rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { freePort, startFork, throwaway, type Actor } from "./lib/fork.ts";
import { startRelayer } from "./lib/relayer.ts";
import { seed, type Ctx } from "./lib/world.ts";

const web = fileURLToPath(new URL("../web", import.meta.url));
const demoFile = `${web}/public/demo.json`;
const listFile = `${web}/public/list.json`;
rmSync(demoFile, { force: true });

console.log("SIMULATION: starting a local fork of BSC testnet. Nothing reaches a real chain.");
const fork = await startFork();
const ctx: Ctx = { publicClient: fork.publicClient, gas: 0n };
const deployer = await throwaway(fork);
const fromBlock = await fork.publicClient.getBlockNumber();
const relayerActor = await throwaway(fork);
const backer = await throwaway(fork);
const founders: Actor[] = [];
for (let i = 0; i < 9; i++) founders.push(await throwaway(fork, 1n));

console.log("Creating 9 demo founders' tokens and enrolling 8 of them…");
const world = await seed(ctx, deployer, founders, 8, "list.json");

const origins = ["http://localhost:5317", "http://127.0.0.1:5317"];
const relayer = await startRelayer({
  publicClient: fork.publicClient, actor: relayerActor, factory: world.factory, port: await freePort(), origins,
});

writeFileSync(listFile, JSON.stringify({ pairs: world.pairs }));
writeFileSync(demoFile, JSON.stringify({
  simulation: true,
  rpcUrl: fork.url,
  relayerUrl: relayer.url,
  registry: world.registry,
  factory: world.factory,
  relayer: relayerActor.account.address,
  fromBlock: (fromBlock + 1n).toString(),
  demo: { founderKeys: founders.map((f) => f.privateKey), backerKey: backer.privateKey },
}));
// After the files exist: the dev server takes its list of public files when it starts.
const server = await createServer({ root: web, configFile: `${web}/vite.config.ts` });
await server.listen();
console.log(`\nReady: ${origins[0]}`);

const stop = () => {
  rmSync(demoFile, { force: true });
  rmSync(listFile, { force: true });
  relayer.close();
  fork.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
