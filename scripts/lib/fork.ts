// A local fork of BSC testnet. Nothing done on it reaches any real chain.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import {
  createPublicClient, createTestClient, createWalletClient, http,
  type Abi, type Address, type Hex, type PublicClient, type Transport, type WalletClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { artifact, link } from "./artifacts.ts";
import { CURVE_PORTAL } from "../../lib/flap.ts";

export const FORK_SOURCE = process.env.FORK_RPC_URL ?? "https://bsc-testnet-rpc.publicnode.com";

/** A port nothing is listening on, so a run never talks to someone else's node by accident. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

export async function startFork() {
  const port = await freePort();
  const local = `${homedir()}/.foundry/bin/anvil`;
  const anvil = spawn(existsSync(local) ? local : "anvil", [
    "--fork-url", FORK_SOURCE, "--port", String(port), "--chain-id", "97", "--silent",
  ], { stdio: ["ignore", "inherit", "inherit"] });
  const url = `http://127.0.0.1:${port}`;
  const publicClient = createPublicClient({ chain: bscTestnet, transport: http(url), pollingInterval: 100 });
  const testClient = createTestClient({ chain: bscTestnet, mode: "anvil", transport: http(url) });
  for (let i = 0; ; i++) {
    try { await publicClient.getBlockNumber(); break; } catch (error) {
      if (i > 150 || anvil.exitCode !== null) throw new Error("anvil did not start", { cause: error });
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  // The node must be the one just spawned, and it must be a fork: Flap's Portal has to be there.
  if (anvil.exitCode !== null || !(await publicClient.getCode({ address: CURVE_PORTAL }))) {
    anvil.kill();
    throw new Error("anvil is not running as a fork of BSC testnet");
  }
  process.once("exit", () => anvil.kill());
  return { url, publicClient, testClient, stop: () => { anvil.kill(); } };
}

export type Fork = Awaited<ReturnType<typeof startFork>>;

/** A throwaway key that only ever holds money on the fork. */
export async function throwaway(fork: Fork, ether = 10n) {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  await fork.testClient.setBalance({ address: account.address, value: ether * 10n ** 18n });
  const wallet = createWalletClient({ account, chain: bscTestnet, transport: http(fork.url) });
  return { privateKey, account, wallet };
}

export interface Actor {
  privateKey: Hex;
  account: PrivateKeyAccount;
  wallet: WalletClient<Transport, typeof bscTestnet, PrivateKeyAccount>;
}

export async function deploy(
  chain: { publicClient: PublicClient }, from: Actor, name: string, args: unknown[] = [],
  options: { file?: string; libraries?: Record<string, Address> } = {},
): Promise<{ address: Address; abi: Abi; gasUsed: bigint }> {
  const { abi, bytecode, links } = artifact(name, options.file);
  const code: Hex = link(bytecode, links, options.libraries ?? {});
  const hash = await from.wallet.deployContract({ abi, bytecode: code, args });
  const receipt = await chain.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deploying ${name} failed`);
  return { address: receipt.contractAddress, abi, gasUsed: receipt.gasUsed };
}
