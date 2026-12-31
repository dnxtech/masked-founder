// The list of (creator, token) pairs, rebuilt from Flap's `TokenCreated` events so anyone can check the published root.
import { parseAbiItem, type Address, type PublicClient } from "viem";
import { CURVE_PORTAL } from "../../lib/flap.ts";
import { listTree } from "../../lib/protocol.ts";

const TOKEN_CREATED = parseAbiItem(
  "event TokenCreated(uint256 ts, address creator, uint256 nonce, address token, string name, string symbol, string meta)",
);
/** The public RPC's largest `eth_getLogs` range. */
const CHUNK = 10_000n;

export async function creatorPairs(client: PublicClient, fromBlock: bigint, toBlock: bigint) {
  const pairs: [Address, Address][] = [];
  for (let start = fromBlock; start <= toBlock; start += CHUNK) {
    const end = start + CHUNK - 1n < toBlock ? start + CHUNK - 1n : toBlock;
    const logs = await client.getLogs({ address: CURVE_PORTAL, event: TOKEN_CREATED, fromBlock: start, toBlock: end });
    for (const log of logs) {
      // A log that does not decode would silently shrink the list, so stop instead.
      if (!log.args.creator || !log.args.token) throw new Error(`undecodable TokenCreated at block ${log.blockNumber}`);
      pairs.push([log.args.creator, log.args.token]);
    }
  }
  return pairs;
}

export async function buildList(client: PublicClient, fromBlock: bigint, toBlock: bigint) {
  const pairs = await creatorPairs(client, fromBlock, toBlock);
  if (pairs.length === 0) throw new Error("no TokenCreated events in that range");
  return {
    chainId: await client.getChainId(),
    portal: CURVE_PORTAL,
    fromBlock: fromBlock.toString(),
    toBlock: toBlock.toString(),
    root: listTree(pairs).root,
    pairs,
  };
}
