import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { isAddress, parseEther, toHex, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { POOL_PORTAL, POOL_TAX_TOKEN_IMPL, mineSalt } from "../../lib/flap.ts";
import {
  identityFromSignature, identityMessage, launchMessage, launcherAbi, listProof, proveFounder, proveOwnership,
  registryAbi, toJson, type LaunchConfig,
} from "../../lib/protocol.ts";
import { About } from "./About.tsx";
import { bnb, loadConfig, readState, reader, short, signer, type Config, type Raise, type State } from "./chain.ts";
import "./style.css";

const BASE = import.meta.env.BASE_URL;
const ZK = { wasm: `${BASE}zk/semaphore-16.wasm`, zkey: `${BASE}zk/semaphore-16.zkey` };
const REASONS: Record<string, string> = {
  RecordInUse: "This founder record already has a live launch.",
  TooFewFounders: "Fewer than 8 founders are enrolled, so there is no crowd to hide in.",
  StaleGroup: "The founder list changed while you were proving. Try again.",
  InvalidProof: "The proof did not verify.",
  NotListed: "This wallet and token are not in the published list.",
  TokenFailsTest: "That token does not pass the founder test.",
  AlreadyEnrolled: "This wallet is already enrolled.",
  IdentityIsPermanent: "This wallet enrolled before with a different secret, and only that one can return.",
  SaleClosed: "The raise has closed.",
  SaleOpen: "The raise is still open.",
  NothingToTake: "There is nothing to take.",
  RecordStillHeld: "The record stays held until probation passes with BNB still in the pool.",
};
const message = (error: unknown) => {
  const text = error instanceof Error ? ((error as any).shortMessage ?? error.message) : String(error);
  const name = Object.keys(REASONS).find((key) => text.includes(key));
  return name ? `${REASONS[name]} (${name})` : text;
};

function App() {
  const [config, setConfig] = useState<Config | null | undefined>(undefined);
  useEffect(() => {
    loadConfig().then(setConfig, () => setConfig(null));
  }, []);
  if (config === undefined) return <main>Loading…</main>;
  if (config === null) {
    return (
      <>
        <div className="banner">
          Simulation only so far: nothing is deployed on a public chain. The app runs on a local fork of BSC testnet.
        </div>
        <main>
          <Title />
          <About />
        </main>
      </>
    );
  }
  return <Page config={config} />;
}

function Title() {
  return (
    <header>
      <h1>Masked Founder</h1>
      <p>Launch from a new wallet. Prove you have launched before. Nobody learns which launch.</p>
    </header>
  );
}

function Page({ config }: { config: Config }) {
  const client = useMemo(() => reader(config), [config]);
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(
    () => readState(client, config).then(setState, (e) => setError(message(e))),
    [client, config],
  );
  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <>
      <div className="banner">
        {config.simulation
          ? "SIMULATION: a local fork of BSC testnet. No real funds. "
          : "BSC testnet. No real funds. "}
        The enrolled founders are our own throwaway test wallets, not real projects.
      </div>
      <main>
        <Title />
        {error && <p className="error">{error}</p>}
        {!state && !error && <p>Reading the chain…</p>}
        {state && (
          <div className={config.relayerUrl ? "columns" : "columns solo"}>
            {config.relayerUrl && (
              <section className="private">
                <h2>Your side <span>your secret stays in this browser</span></h2>
                <Prove config={config} client={client} state={state} refresh={refresh} />
                <Enrol config={config} client={client} state={state} refresh={refresh} />
              </section>
            )}
            <section>
              <h2>What everyone sees</h2>
              {state.raises.length === 0 && <ClosedCard state={state} />}
              {state.raises.map((raise) => (
                <Card key={raise.launcher} config={config} client={client} raise={raise} now={state.now} refresh={refresh} />
              ))}
            </section>
          </div>
        )}
        {!config.relayerUrl && <About />}
      </main>
    </>
  );
}

interface Props {
  config: Config;
  client: ReturnType<typeof reader>;
  state: State;
  refresh: () => Promise<void>;
}

function Prove({ config, client, state, refresh }: Props) {
  const demo = config.demo;
  const [who, setWho] = useState(3);
  const [name, setName] = useState("Second Act");
  const [symbol, setSymbol] = useState("ACT2");
  const [payout, setPayout] = useState<string>(() => (demo ? privateKeyToAccount(generatePrivateKey()).address : ""));
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function prove() {
    setResult(null);
    try {
      if (!isAddress(payout)) throw new Error("Enter the new wallet's address.");
      setBusy("Signing with the old wallet (no transaction)…");
      const wallet = await signer(config, demo?.founderKeys[who]);
      const identity = identityFromSignature(
        await wallet.signMessage({ account: wallet.account!, message: identityMessage(config.registry, 97) }),
      );
      setBusy("Building the zero-knowledge proof…");
      const block = await client.getBlock();
      const launch: LaunchConfig = {
        name, symbol, meta: "bafkreig4y5nwb4izyilbbmiydumvkld446d4k7j4ohg3x3q2lfel3fo4yq",
        salt: mineSalt(POOL_PORTAL, POOL_TAX_TOKEN_IMPL, toHex(crypto.getRandomValues(new Uint8Array(16)))).salt,
        targetRaise: parseEther("2.6"), saleDuration: 86_400n, openBy: block.timestamp + 3600n,
        payout: payout as Address,
      };
      const registry = { address: config.registry, abi: registryAbi } as const;
      const [leaves, scope] = await Promise.all([
        client.readContract({ ...registry, functionName: "allLeaves" }),
        client.readContract({ ...registry, functionName: "SCOPE" }),
      ]);
      // Computed here, so the RPC does not learn the new wallet before the raise is public.
      const signed = launchMessage(97, config.factory, launch);
      const proof = await proveFounder(identity, leaves, signed, scope, ZK);
      setBusy("Asking the relayer to open the raise…");
      const response = await fetch(`${config.relayerUrl}/open`, {
        method: "POST", headers: { "content-type": "application/json" }, body: toJson({ config: launch, proof }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setResult({ ok: true, text: "Raise opened. Your new wallet sent nothing and paid nothing." });
      await refresh();
    } catch (error) {
      setResult({ ok: false, text: message(error) });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="panel">
      <h3>Open a raise from a new wallet</h3>
      {demo && (
        <label>
          Old wallet (demo)
          <select value={who} onChange={(e) => setWho(Number(e.target.value))}>
            {demo.founderKeys.map((key, i) => (
              <option key={key} value={i}>
                Founder {i + 1}, creator of Past Token {i + 1}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        New wallet (receives the trading tax)
        <input value={payout} onChange={(e) => setPayout(e.target.value)} spellCheck={false} placeholder="0x…" />
      </label>
      <p className="hint">Use a wallet with no history, never funded from your old one.</p>
      <div className="row">
        <label>
          Token name
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Symbol
          <input value={symbol} onChange={(e) => setSymbol(e.target.value)} />
        </label>
      </div>
      <button className="primary" onClick={prove} disabled={!!busy}>
        {busy || (state.raises.length ? "Try to open another raise" : "Prove my record")}
      </button>
      {result && <p className={result.ok ? "good" : "error"} role="status">{result.text}</p>}
    </div>
  );
}

function Enrol({ config, client, state, refresh }: Props) {
  const demo = config.demo;
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function enrol() {
    setBusy(true);
    setResult(null);
    try {
      const wallet = await signer(config, demo?.founderKeys[8]);
      const account = wallet.account!;
      const { pairs } = (await (await fetch(`${BASE}list.json`, { cache: "no-store" })).json()) as {
        pairs: [Address, Address][];
      };
      const mine = (token || pairs.find(([c]) => c.toLowerCase() === account.address.toLowerCase())?.[1]) as Address;
      if (!mine) throw new Error("this wallet and token are not in the published list");
      const identity = identityFromSignature(
        await wallet.signMessage({ account, message: identityMessage(config.registry, 97) }),
      );
      const scope = await client.readContract({
        address: config.registry, abi: registryAbi, functionName: "ENROL_SCOPE",
      });
      const own = await proveOwnership(identity, account.address, scope, ZK);
      const hash = await wallet.writeContract({
        account, address: config.registry, abi: registryAbi, functionName: "enrol",
        args: [mine, listProof(pairs, account.address, mine), own],
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("enrolment reverted");
      setResult({ ok: true, text: "Enrolled. This step is public: it says who may later launch." });
      await refresh();
    } catch (error) {
      setResult({ ok: false, text: message(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="panel">
      <summary>Enrol an old wallet (once, in public)</summary>
      {!demo && (
        <label>
          Your earlier token
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="0x…7777" spellCheck={false} />
        </label>
      )}
      <button onClick={enrol} disabled={busy}>
        {busy ? "Enrolling…" : demo ? "Enrol demo founder 9" : "Sign and enrol"}
      </button>
      {result && <p className={result.ok ? "good" : "error"} role="status">{result.text}</p>}
    </details>
  );
}

function Founders({ founders }: { founders: State["founders"] }) {
  return (
    <ul className="founders">
      {founders.map((f) => (
        <li key={f.token} title={f.token}>
          {f.tokenName} <code>{short(f.token)}</code>
        </li>
      ))}
    </ul>
  );
}

function ClosedCard({ state }: { state: State }) {
  const { founders, active, needed } = state;
  return (
    <div className="card">
      <div className="mask" aria-hidden="true">?</div>
      <h3>Unknown founder</h3>
      <p className="claim">Raise closed.</p>
      <Founders founders={founders} />
      {active < needed && <p className="error">{needed} enrolled founders are needed; there are {active}.</p>}
    </div>
  );
}

interface CardProps extends Omit<Props, "state"> {
  raise: Raise;
  now: bigint;
}

function Card(props: CardProps) {
  const { raise } = props;
  return (
    <div className="card open">
      <div className="mask" aria-hidden="true">✓</div>
      <h3>{raise.name} <span>${raise.symbol}</span></h3>
      {raise.crowd ? (
        <>
          <p className="claim">
            Enrolled by the creator of one of these {raise.crowd.length} tokens. <strong>Nobody can tell which.</strong>
          </p>
          <Founders founders={raise.crowd} />
        </>
      ) : (
        <p className="error">The founder list for this raise could not be rebuilt from the chain.</p>
      )}
      <RaisePanel {...props} />
    </div>
  );
}

function RaisePanel({ config, client, raise, now, refresh }: CardProps) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function act(functionName: "contribute" | "claim" | "refund" | "freeRecord", value?: bigint) {
    setBusy(true);
    setNote("");
    try {
      const wallet = await signer(config, config.demo?.backerKey as Hex | undefined);
      // Simulated first, so a refusal shows the contract's own reason.
      const { request } = await client.simulateContract({
        account: wallet.account!, address: raise.launcher, abi: launcherAbi, functionName, value,
      } as any);
      const hash = await wallet.writeContract({ ...(request as any), account: wallet.account! });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
      setNote(functionName === "claim" ? "Claimed." : "");
      await refresh();
    } catch (error) {
      setNote(message(error));
    } finally {
      setBusy(false);
    }
  }

  const launched = raise.launchedAt > 0n;
  const missed = !launched && now >= raise.deadline;
  const canFree = !raise.recordFreed && (missed || (launched && now >= raise.launchedAt + raise.probation));
  const left = raise.target - raise.raised;
  const step = left < parseEther("1.3") ? left : parseEther("1.3");
  return (
    <div className="raise">
      {!missed && <progress value={launched ? 1000 : Number((raise.raised * 1000n) / raise.target)} max={1000} />}
      <p>
        {launched ? `${bnb(raise.target)} raised` : `${bnb(raise.raised)} of ${bnb(raise.target)}`}
      </p>
      {launched ? (
        <>
          <p className="good">Launched on Flap. Token <code>{short(raise.token)}</code>, pool open.</p>
          <button onClick={() => act("claim")} disabled={busy}>
            {config.demo ? "Claim as demo backer" : "Claim my tokens"}
          </button>
        </>
      ) : missed ? (
        <>
          <p>The target was missed. Backers can take their BNB back.</p>
          <button onClick={() => act("refund")} disabled={busy}>Refund my contribution</button>
        </>
      ) : (
        <button className="primary" onClick={() => act("contribute", step)} disabled={busy}>
          {busy ? "Sending…" : `Back with ${bnb(step)}`}
        </button>
      )}
      {canFree && <button onClick={() => act("freeRecord")} disabled={busy}>Free the founder's record</button>}
      <p className="hint">
        Founder: never send a transaction to your own raise from your old wallet. Backing it or freeing the record from
        there points at you.
      </p>
      {note && <p className={note === "Claimed." ? "good" : "error"} role="status">{note}</p>}
      <dl>
        <dt>Opened by</dt>
        <dd>a transaction the new wallet did not send</dd>
        <dt>Tax goes to</dt>
        <dd><code>{short(raise.payout)}</code>, the new wallet named in the proof</dd>
        <dt>Founder record</dt>
        <dd>
          <code>{short(toHex(raise.nullifier, { size: 32 }))}</code>,{" "}
          {raise.recordFreed ? "freed" : "one live launch at a time"}
        </dd>
        <dt>Which old wallet</dt>
        <dd>not on the chain. Whoever gets that wallet's key or signature could work it out.</dd>
      </dl>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
