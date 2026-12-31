// The relayer refuses what it should before it touches the chain.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { freePort } from "../scripts/lib/fork.ts";
import { parseRequest, startRelayer } from "../scripts/lib/relayer.ts";

const ORIGIN = "http://localhost:5317";
let relayer: Awaited<ReturnType<typeof startRelayer>>;

before(async () => {
  // No chain behind it: every request here must be answered without one.
  relayer = await startRelayer({
    publicClient: {} as never, actor: {} as never, factory: "0x0000000000000000000000000000000000000001",
    port: await freePort(), origins: [ORIGIN],
  });
});
after(() => relayer.close());

const post = (body: string, headers: Record<string, string> = {}) =>
  fetch(`${relayer.url}/open`, { method: "POST", body, headers });

test("a page from another origin cannot make the relayer spend", async () => {
  const response = await post("{}", { origin: "http://evil.example" });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});

test("the project's page is allowed", async () => {
  const response = await fetch(`${relayer.url}/open`, { method: "OPTIONS", headers: { origin: ORIGIN } });
  assert.equal(response.headers.get("access-control-allow-origin"), ORIGIN);
});

test("malformed and oversized requests are refused", async () => {
  assert.equal((await post("not json")).status, 400);
  // Valid JSON, so only the size limit can be what refuses it.
  const oversized = await post(JSON.stringify({ config: {}, padding: "x".repeat(20_000) }));
  assert.equal(oversized.status, 400);
  assert.equal(((await oversized.json()) as { error: string }).error, "request too large");
  assert.equal((await post(JSON.stringify({ config: {}, proof: {} }))).status, 400);
});

test("amounts arrive as strings and become bigints", () => {
  const { config } = parseRequest(JSON.stringify({
    config: { name: "n", symbol: "s", meta: "m", targetRaise: "2600000000000000000", saleDuration: "60", openBy: "5" },
    proof: {},
  }));
  assert.equal(config.targetRaise, 2_600_000_000_000_000_000n);
});
