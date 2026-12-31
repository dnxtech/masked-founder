// What the hosted site says about itself. The same facts as the README, shorter.
const REPO: string | undefined = import.meta.env.VITE_REPO_URL;

export function About() {
  return (
    <section className="about">
      {/* Hidden if the file is not there, so a build without the video still looks right. */}
      <video
        controls
        preload="metadata"
        src={`${import.meta.env.BASE_URL}video.mp4`}
        onError={(event) => (event.currentTarget.hidden = true)}
      />
      <h2>How it works</h2>
      <ol>
        <li>The creator of an earlier Flap token enrols once, in public, into the group of proven founders.</li>
        <li>Later, from a new wallet, their browser proves in zero knowledge that they are one of the group.</li>
        <li>A relayer sends the proof, so no transaction links the two wallets.</li>
        <li>A Flap Pool Launch raise opens. The trading tax goes to the new wallet.</li>
        <li>One live launch per founder record, enforced by the contract. Nobody votes.</li>
      </ol>
      <h2>What stays private, and what does not</h2>
      <dl>
        <dt>Private</dt>
        <dd>Which enrolled founder opened a raise. No transaction funds or links the new wallet from the old one.</dd>
        <dt>Public</dt>
        <dd>Who enrolled, the founder list, the new wallet, the tax it receives, every backer and amount.</dd>
      </dl>
      <h2>Know before relying on it</h2>
      <ul>
        <li>Whoever gets the old wallet's key or signature can find every raise its owner opened.</li>
        <li>The crowd is only the enrolled founders, and someone enrolling many wallets can shrink it.</li>
        <li>The relayer and the RPC see your network address.</li>
        <li>It shows a founder has a record, not that the founder is honest.</li>
        <li>Unaudited. Testnet only: Flap's mainnet Portal does not accept this factory.</li>
      </ul>
      <h2>Run it</h2>
      <pre>npm ci{"\n"}forge soldeer install{"\n"}npm run demo</pre>
      {REPO && (
        <p>
          <a href={REPO}>Source code, tests and the full privacy notes</a>
        </p>
      )}
    </section>
  );
}
