// Records the captioned demo video from a running `npm run demo` (a simulation; every caption card says so).
// Needs macOS (for the encoder) and Google Chrome. Start the demo fresh, then:  node scripts/record-video.mjs
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const APP = "http://localhost:5317/";
const OUT = fileURLToPath(new URL("../web/public/video.mp4", import.meta.url));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const work = mkdtempSync(join(tmpdir(), "masked-founder-video-"));

const chrome = spawn(CHROME, [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "--no-first-run",
  "--hide-scrollbars", "about:blank",
], { stdio: "ignore" });

async function devtoolsPort() {
  for (let i = 0; i < 100; i++) {
    try {
      return readFileSync(join(work, "profile", "DevToolsActivePort"), "utf8").split("\n")[0];
    } catch {
      await sleep(100);
    }
  }
  throw new Error("Chrome did not start");
}

async function connect() {
  const port = await devtoolsPort();
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = fail;
  });
  const waiting = new Map();
  let id = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const pending = waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    message.error ? pending.fail(new Error(message.error.message)) : pending.done(message.result);
  };
  return (method, params = {}) =>
    new Promise((done, fail) => {
      waiting.set(++id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });
}

const frames = [];
let recording = true;

async function main() {
  const cdp = await connect();
  const run = async (expression) => {
    const { result, exceptionDetails } = await cdp("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(`${expression}: ${exceptionDetails.exception?.description}`);
    return result.value;
  };
  const until = async (expression, seconds = 90) => {
    for (let i = 0; i < seconds * 5; i++) {
      if (await run(expression)) return;
      await sleep(200);
    }
    throw new Error(`timed out waiting for ${expression}`);
  };

  // 1280x720 layout at 1.5x gives a 1080p picture.
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await cdp("Page.enable");
  await cdp("Page.navigate", { url: APP });
  await until(`!!document.querySelector('.card') && document.body.innerText.includes('SIMULATION')`);
  if (await run(`!!document.querySelector('.card.open')`)) throw new Error("restart the demo: a raise is already open");

  await run(`(() => {
    const style = document.createElement('style');
    style.textContent = \`
      html { scroll-behavior: smooth; }
      body { padding-bottom: 170px; }
      .banner { position: sticky; top: 0; z-index: 5; }
      #caption { position: fixed; left: 0; right: 0; bottom: 0; z-index: 10; min-height: 96px; display: grid;
        place-items: center; padding: 14px 80px; background: #17181cf2; color: #fff; font-size: 25px;
        line-height: 1.4; text-align: center; }
      #slide { position: fixed; inset: 0; z-index: 20; display: flex; flex-direction: column; justify-content: center;
        padding: 0 130px; background: #f6f5f1; color: #17181c; }
      #slide h1 { font-size: 58px; margin: 0 0 24px; line-height: 1.15; }
      #slide p { font-size: 30px; line-height: 1.45; margin: 0 0 18px; }
      #slide small { position: absolute; left: 130px; bottom: 44px; font-size: 19px; color: #5f636d; }
      .card dl { scroll-margin-bottom: 170px; }
      .pressed { outline: 6px solid #f59e0b !important; outline-offset: 3px; }
    \`;
    document.head.append(style);
    for (const id of ['slide', 'caption']) {
      const element = document.createElement('div');
      element.id = id;
      element.hidden = true;
      element.style.display = 'none';
      document.body.append(element);
    }
  })()`);

  const overlay = (id, html, display) =>
    run(`(() => { const e = document.getElementById('${id}'); e.innerHTML = ${JSON.stringify(html)};
      e.hidden = ${!html}; e.style.display = ${JSON.stringify(html ? display : "none")}; })()`);
  const slide = async (title, lines, seconds) => {
    await overlay("caption", "", "grid");
    await overlay(
      "slide",
      `<h1>${title}</h1>${lines.map((line) => `<p>${line}</p>`).join("")}` +
        `<small>Simulation on a local fork of BSC testnet. No real funds.</small>`,
      "flex",
    );
    await sleep(seconds * 1000);
    await overlay("slide", "", "flex");
  };
  const say = async (text, seconds = 0) => {
    await overlay("caption", text, "grid");
    await sleep(seconds * 1000);
  };
  const show = async (selector, block = "center") => {
    await run(`document.querySelector('${selector}').scrollIntoView({ block: '${block}', behavior: 'smooth' })`);
    await sleep(900);
  };
  const press = async (selector) => {
    await run(`document.querySelector('${selector}').classList.add('pressed')`);
    await sleep(900);
    await run(`(() => { const e = document.querySelector('${selector}'); e.classList.remove('pressed'); e.click(); })()`);
  };

  const capture = (async () => {
    while (recording) {
      const { data } = await cdp("Page.captureScreenshot", { format: "jpeg", quality: 92 });
      const file = join(work, `${String(frames.length).padStart(5, "0")}.jpg`);
      writeFileSync(file, Buffer.from(data, "base64"));
      frames.push({ file, at: performance.now() });
      await sleep(80);
    }
  })();

  await slide("Masked Founder", ["Launch from a new wallet and still prove you have launched before."], 6);
  await slide("The problem", [
    "A token creator's next launch has two bad options.",
    "<b>A new wallet</b> looks like any rugger.",
    "<b>The old wallet</b> hands copy-traders, holders and critics the link to everything it does.",
  ], 13);
  await slide("The idea", [
    "Prove you are <b>one of</b> the founders who enrolled, without saying which one.",
    "A zero-knowledge group proof (Semaphore v4) opens a <b>Flap Pool Launch</b> raise from a fresh wallet.",
  ], 12);

  await say("What backers see first: an unknown founder, and a list of eight past Flap tokens. The raise is closed.", 9);
  await say("The founder picks the old wallet. It only signs a message. The trading tax will go to a new wallet.", 9);
  await say("The browser builds the proof. The secret never leaves it.", 2);
  await press(".private .panel button.primary");
  await until(`!!document.querySelector('.card.open')`);
  await show(".card.open", "start");
  await say("A relayer submits the proof. The new wallet sent nothing and paid nothing.", 9);
  await say("Enrolled by the creator of one of these eight tokens. Nobody can tell which.", 8);
  await show(".card.open dl", "end");
  await say("On chain: the crowd, the new wallet and a founder record id. Not which old wallet.", 11);

  await show(".private .panel");
  await say("One live launch per founder record. What if the same founder tries again?", 3);
  await press(".private .panel button.primary");
  await until(`!!document.querySelector('.private .panel [role=status].error')`);
  await say("The contract refuses it. Nobody votes: the rule is enforced on chain.", 8);

  await show(".card.open .raise button.primary");
  await say("A backer fills half of the raise...", 2);
  await press(".card.open .raise button.primary");
  await until(`document.querySelector('.card.open .raise').innerText.includes('1.3 tBNB of')`);
  await sleep(2500);
  await say("...and then the rest.", 1);
  await press(".card.open .raise button.primary");
  await until(`document.querySelector('.card.open').innerText.includes('Launched on Flap')`);
  await show(".card.open .raise .good");
  await say("At the target the token launches on Flap with its pool open. Backers claim their tokens.", 10);

  await slide("What stays private", [
    "<b>Private:</b> which founder opened the raise. No transaction links the old wallet to the new one.",
    "<b>Public:</b> who enrolled, the founder list, the new wallet, its tax, every backer and amount.",
  ], 13);
  await slide("Limits", [
    "The crowd here is eight of our own test wallets.",
    "Whoever gets the old wallet's key or signature can unmask its raises.",
    "The relayer and RPC see your network address.",
    "It shows a record, not honesty. Unaudited. Testnet only.",
  ], 15);
  await slide("How it is checked", [
    "26 contract tests, and a test against Flap's deployed Portals on a fork.",
    "An end-to-end run with real proofs, where copied, tampered and invented-crowd proofs are refused.",
  ], 10);
  await slide("Masked Founder", ["Your record comes with you. Your wallet history stays behind."], 6);

  recording = false;
  await capture;
}

try {
  await main();
  const list = frames.map((frame, i) => `${(((frames[i + 1]?.at ?? frame.at + 100) - frame.at) / 1000).toFixed(3)}\t${frame.file}`);
  writeFileSync(join(work, "frames.txt"), `${list.join("\n")}\n`);
  const encoder = fileURLToPath(new URL("./encode-video.swift", import.meta.url));
  // Encoded beside the frames and copied over: the encoder leaves temporary files next to its output.
  const video = join(work, "video.mp4");
  const encode = spawnSync("swift", ["-suppress-warnings", encoder, join(work, "frames.txt"), video], { stdio: "inherit" });
  if (encode.status !== 0) throw new Error("encoding failed");
  copyFileSync(video, OUT);
  console.log(`${frames.length} frames -> ${OUT}`);
} finally {
  recording = false;
  chrome.kill();
  await sleep(500);
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
