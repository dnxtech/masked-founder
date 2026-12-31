// Rebuild the creator list from chain logs and print or save it. Read-only: sends nothing.
//   node scripts/list.ts --from 151690000 --to 151700000 [--out list.json] [--rpc URL]
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, http } from "viem";
import { bscTestnet } from "viem/chains";
import { buildList } from "./lib/list.ts";

const { values } = parseArgs({
  options: {
    rpc: { type: "string", default: "https://bsc-testnet-rpc.publicnode.com" },
    from: { type: "string" },
    to: { type: "string" },
    out: { type: "string" },
  },
});

const client = createPublicClient({ chain: bscTestnet, transport: http(values.rpc) });
const to = values.to ? BigInt(values.to) : await client.getBlockNumber();
const from = values.from ? BigInt(values.from) : to - 9_999n;
const list = await buildList(client, from, to);
if (values.out) writeFileSync(values.out, `${JSON.stringify(list, null, 2)}\n`);
console.log(`blocks ${from}-${to}: ${list.pairs.length} (creator, token) pairs, root ${list.root}`);
