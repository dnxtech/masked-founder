import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { isAddress, parseEther, toHex, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { POOL_PORTAL, POOL_TAX_TOKEN_IMPL, mineSalt } from "../../lib/flap.ts";
import {
  factoryAbi, identityFromSignature, identityMessage, launcherAbi, listProof, proveFounder, registryAbi, toJson,
  type LaunchConfig,
} from "../../lib/protocol.ts";
import { bnb, loadConfig, readState, reader, short, signer, type Config, type Raise, type State } from "./chain.ts";
import "./style.css";

const ZK = { wasm: "/zk/semaphore-16.wasm", zkey: "/zk/semaphore-16.zkey" };
const REASONS: Record<string, string> = {
  RecordInUse: "This founder record already has a live launch.",
  TooFewFounders: "Fewer than 8 founders are enrolled, so there is no crowd to hide in.",
  StaleGroup: "The founder list changed while you were proving. Try again.",
  InvalidProof: "The proof did not verify.",
  NotListed: "This wallet and token are not in the published list.",
  TokenFailsTest: "That token does not pass the founder test.",
  AlreadyEnrolled: "This wallet is already enrolled.",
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
      <main>
        <h1>Masked Founder</h1>
        <p>Not configured. Run <code>npm run demo</code> for the simulation on a local fork.</p>
      </main>
    );
  }
  return <Page config={config} />;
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
      {config.simulation && (
        <div className="banner">
          SIMULATION: a local fork of BSC testnet. No real funds. The enrolled founders are our own throwaway test
          wallets, not real projects.
        </div>
      )}
      <main>
        <header>
          <h1>Masked Founder</h1>
          <p>Launch from a new wallet. Prove you have launched before. Nobody learns which launch.</p>
        </header>
        {error && <p className="error">{error}</p>}
        {state && (
          <div className="columns">
            <section className="private">
              <h2>Your side <span>stays in this browser</span></h2>
              <Prove config={config} client={client} state={state} refresh={refresh} />
              <Enrol config={config} client={client} state={state} refresh={refresh} />
            </section>
            <section>
              <h2>What everyone sees</h2>
              <Card config={config} client={client} state={state} refresh={refresh} />
            </section>
          </div>
        )}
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
      const [leaves, scope, signed] = await Promise.all([
        client.readContract({ ...registry, functionName: "allLeaves" }),
        client.readContract({ ...registry, functionName: "SCOPE" }),
        client.readContract({ address: config.factory, abi: factoryAbi, functionName: "messageFor", args: [launch] }),
      ]);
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
        {busy || (state.raise ? "Try to open another raise" : "Prove my record")}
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
      const { pairs } = (await (await fetch("/list.json", { cache: "no-store" })).json()) as {
        pairs: [Address, Address][];
      };
      const mine = (token || pairs.find(([c]) => c.toLowerCase() === account.address.toLowerCase())?.[1]) as Address;
      if (!mine) throw new Error("this wallet and token are not in the published list");
      const identity = identityFromSignature(
        await wallet.signMessage({ account, message: identityMessage(config.registry, 97) }),
      );
      const hash = await wallet.writeContract({
        account, address: config.registry, abi: registryAbi, functionName: "enrol",
        args: [identity.commitment, mine, listProof(pairs, account.address, mine)],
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

function Card({ config, client, state, refresh }: Props) {
  const { raise, active, needed } = state;
  const founders = raise ? raise.crowd : state.founders;
  return (
    <div className={`card ${raise ? "open" : ""}`}>
      <div className="mask" aria-hidden="true">{raise ? "✓" : "?"}</div>
      {raise ? (
        <>
          <h3>{raise.name} <span>${raise.symbol}</span></h3>
          <p className="claim">
            Enrolled by the creator of one of these {founders.length} tokens. <strong>Nobody can tell which.</strong>
          </p>
        </>
      ) : (
        <>
          <h3>Unknown founder</h3>
          <p className="claim">Raise closed.</p>
        </>
      )}
      <ul className="founders">
        {founders.map((f) => (
          <li key={f.token} title={f.token}>
            {f.tokenName} <code>{short(f.token)}</code>
          </li>
        ))}
      </ul>
      {!raise && active < needed && <p className="error">{needed} enrolled founders are needed; there are {active}.</p>}
      {raise && <RaisePanel config={config} client={client} raise={raise} refresh={refresh} />}
    </div>
  );
}

function RaisePanel({ config, client, raise, refresh }: Omit<Props, "state"> & { raise: Raise }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [claimed, setClaimed] = useState<Address | null>(null);

  async function act(functionName: "contribute" | "claim", value?: bigint) {
    setBusy(true);
    setNote("");
    try {
      const wallet = await signer(config, config.demo?.backerKey as Hex | undefined);
      const hash = await wallet.writeContract({
        account: wallet.account!, address: raise.launcher, abi: launcherAbi, functionName, value,
      } as any);
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
      if (functionName === "claim") setClaimed(raise.launcher);
      await refresh();
    } catch (error) {
      setNote(message(error));
    } finally {
      setBusy(false);
    }
  }

  const left = raise.target - raise.raised;
  const step = left < parseEther("1.3") ? left : parseEther("1.3");
  return (
    <div className="raise">
      <progress value={Number((raise.raised * 1000n) / raise.target)} max={1000} />
      <p>
        {bnb(raise.raised)} of {bnb(raise.target)}
      </p>
      {raise.launched ? (
        <>
          <p className="good">Launched on Flap. Token <code>{short(raise.token)}</code>, pool open.</p>
          <button onClick={() => act("claim")} disabled={busy || claimed === raise.launcher}>
            {claimed === raise.launcher ? "Claimed" : config.demo ? "Claim as demo backer" : "Claim my tokens"}
          </button>
        </>
      ) : (
        <button className="primary" onClick={() => act("contribute", step)} disabled={busy}>
          {busy ? "Sending…" : `Back with ${bnb(step)}`}
        </button>
      )}
      {note && <p className="error">{note}</p>}
      <dl>
        <dt>Opened by</dt>
        <dd>the relayer <code>{short(config.relayer)}</code></dd>
        <dt>Tax goes to</dt>
        <dd><code>{short(raise.payout)}</code>, the new wallet named in the proof</dd>
        <dt>Founder record</dt>
        <dd><code>{short(toHex(raise.nullifier, { size: 32 }))}</code>, one live launch at a time</dd>
        <dt>Which old wallet</dt>
        <dd>not recorded anywhere</dd>
      </dl>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
