// Reads and writes for the page.
import {
  createPublicClient, createWalletClient, custom, formatEther, http, parseAbi,
  type Account, type Address, type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { factoryAbi, launcherAbi, registryAbi } from "../../lib/protocol.ts";

export interface Config {
  simulation?: boolean;
  rpcUrl: string;
  /** Empty on a hosted copy with no relayer: the page then only shows what is on the chain. */
  relayerUrl: string;
  registry: Address;
  factory: Address;
  relayer: Address;
  /** The block the registry was deployed in: where to start reading its events. */
  fromBlock: string;
  /** Only in the simulation: throwaway keys of a local fork. */
  demo?: { founderKeys: Hex[]; backerKey: Hex };
}

export async function loadConfig(): Promise<Config | null> {
  for (const file of ["demo.json", "config.json"]) {
    const response = await fetch(`${import.meta.env.BASE_URL}${file}`, { cache: "no-store" });
    // A dev server answers an unknown path with the page itself, so check the type too.
    if (response.ok && response.headers.get("content-type")?.includes("json")) return response.json();
  }
  return null;
}

export const reader = (config: Config) =>
  createPublicClient({ chain: bscTestnet, transport: http(config.rpcUrl), pollingInterval: 250 });

/** A wallet that can sign: a demo key in the simulation, otherwise the browser's wallet extension. */
export async function signer(config: Config, demoKey?: Hex) {
  if (demoKey) {
    return createWalletClient({
      account: privateKeyToAccount(demoKey) as Account, chain: bscTestnet, transport: http(config.rpcUrl),
    });
  }
  const injected = (window as any).ethereum;
  if (!injected) throw new Error("No wallet extension found in this browser.");
  const wallet = createWalletClient({ chain: bscTestnet, transport: custom(injected) });
  const [address] = await wallet.requestAddresses();
  await wallet.switchChain({ id: bscTestnet.id });
  return createWalletClient({ account: address, chain: bscTestnet, transport: custom(injected) });
}

const tokenAbi = parseAbi(["function name() view returns (string)"]);

export interface Founder {
  token: Address;
  tokenName: string;
}

export interface Raise {
  launcher: Address;
  name: string;
  symbol: string;
  raised: bigint;
  target: bigint;
  deadline: bigint;
  launchedAt: bigint;
  probation: bigint;
  recordFreed: boolean;
  token: Address;
  payout: Address;
  nullifier: bigint;
  /** The founders enrolled when this raise opened, or null if that list could not be rebuilt. */
  crowd: Founder[] | null;
}

export interface State {
  founders: Founder[];
  active: number;
  needed: number;
  /** The chain's clock, which the contracts go by. */
  now: bigint;
  /** Newest first. */
  raises: Raise[];
}

export async function readState(client: PublicClient, config: Config): Promise<State> {
  const registry = { address: config.registry, abi: registryAbi } as const;
  const [leaves, active, needed, launchers, block] = await Promise.all([
    client.readContract({ ...registry, functionName: "allLeaves" }),
    client.readContract({ ...registry, functionName: "activeMembers" }),
    client.readContract({ ...registry, functionName: "MIN_FOUNDERS" }),
    client.readContract({ address: config.factory, abi: factoryAbi, functionName: "launchers" }),
    client.getBlock(),
  ]);
  const founders = await Promise.all(
    leaves.filter((leaf) => leaf !== 0n).map(async (leaf) => {
      const [, token] = await client.readContract({ ...registry, functionName: "members", args: [leaf] });
      return founder(client, token);
    }),
  );
  const raises = await Promise.all([...launchers].reverse().map((launcher) => readRaise(client, config, launcher)));
  return { founders, active: Number(active), needed: Number(needed), now: block.timestamp, raises };
}

async function founder(client: PublicClient, token: Address): Promise<Founder> {
  return { token, tokenName: await client.readContract({ address: token, abi: tokenAbi, functionName: "name" }) };
}

/** Replay enrolments and removals that came before the raise opened, to the log: a block can hold both. */
async function crowdAt(client: PublicClient, config: Config, launcher: Address, block: bigint) {
  const [opened] = await client.getContractEvents({
    address: config.factory, abi: factoryAbi, eventName: "RaiseOpened", args: { launcher },
    fromBlock: block, toBlock: block,
  });
  if (!opened) throw new Error("no RaiseOpened event");
  const members = new Map<bigint, Address>();
  for (let from = BigInt(config.fromBlock); from <= block; from += 10_000n) {
    const to = from + 9_999n < block ? from + 9_999n : block;
    const logs = await client.getContractEvents({
      address: config.registry, abi: registryAbi, fromBlock: from, toBlock: to,
    });
    for (const log of logs as any[]) {
      if (log.blockNumber === block && log.logIndex > opened.logIndex) continue;
      if (log.eventName === "Enrolled") members.set(log.args.commitment, log.args.token);
      if (log.eventName === "Removed") members.delete(log.args.commitment);
    }
  }
  return Promise.all([...members.values()].map((token) => founder(client, token)));
}

async function readRaise(client: PublicClient, config: Config, launcher: Address): Promise<Raise> {
  const get = (functionName: any) =>
    client.readContract({ address: launcher, abi: launcherAbi, functionName }) as Promise<any>;
  const [name, symbol, raised, target, deadline, launchedAt, probation, recordFreed, token, payout, nullifier,
    openedBlock, size] = await Promise.all([
      "name", "symbol", "raised", "targetRaise", "saleDeadline", "launchedAt", "probation", "recordFreed", "token",
      "payout", "nullifier", "openedBlock", "crowd",
    ].map(get));
  // Never show a crowd that differs from what the contract recorded; one bad raise must not blank the page.
  const crowd = await crowdAt(client, config, launcher, openedBlock).then(
    (found) => (found.length === Number(size) ? found : null),
    () => null,
  );
  return {
    launcher, name, symbol, raised, target, deadline, launchedAt, probation, recordFreed, token, payout, nullifier, crowd,
  };
}

export const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;
export const bnb = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString("en-US", { maximumFractionDigits: 3 })} tBNB`;
