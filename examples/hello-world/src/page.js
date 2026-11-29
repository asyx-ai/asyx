// The "Hello, world" page. One self-contained document: no external fonts, scripts or images, so it
// loads instantly through the tunnel and the strict Content-Security-Policy in server code holds.
export function page(nonce) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Hello, world</title>
<style>
  /* Layout: one left-aligned column; the picture is one app lit inside a computer, its tunnel running out to you. */
  :root {
    --bg: #eef0f4; --surface: #ffffff; --ink: #0b0d12; --muted: #5d6475; --faint: #c9cdd6;
    --accent: #2f55ff; --live: #ff5a1f; --tile: #e2e5ec;
    --sans: ui-sans-serif, -apple-system, "SF Pro Display", "Segoe UI Variable Display", "Segoe UI", Roboto, system-ui, sans-serif;
    --mono: ui-monospace, "SF Mono", "Cascadia Code", "JetBrains Mono", Menlo, Consolas, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) { --bg: #0a0b0f; --surface: #12141b; --ink: #f2f4f8; --muted: #8b92a5; --faint: #2a2e3a; --accent: #6d86ff; --live: #ff7a45; --tile: #1a1d27; color-scheme: dark; }
  }
  :root[data-theme="dark"] { --bg: #0a0b0f; --surface: #12141b; --ink: #f2f4f8; --muted: #8b92a5; --faint: #2a2e3a; --accent: #6d86ff; --live: #ff7a45; --tile: #1a1d27; color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; }
  body {
    background: var(--bg); color: var(--ink); font: 17px/1.5 var(--sans); -webkit-font-smoothing: antialiased;
    min-height: 100vh; display: flex; flex-direction: column;
    padding-block: clamp(20px, 4vw, 40px); padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px));
  }
  .wrap { width: min(1040px, 100%); margin: 0 auto; flex: 1; display: flex; flex-direction: column; gap: clamp(28px, 5vw, 48px); }
  header { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font: 500 14px/1 var(--mono); }
  .live { display: inline-flex; align-items: center; gap: 8px; color: var(--live); text-transform: uppercase; letter-spacing: .12em; font-size: 12px; }
  .live i { width: 8px; height: 8px; border-radius: 50%; background: var(--live); animation: beat 1.6s ease-out infinite; }
  @keyframes beat { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--live) 55%, transparent); } 100% { box-shadow: 0 0 0 10px transparent; } }
  .addr { color: var(--ink); min-width: 0; overflow-wrap: anywhere; }
  button { font: 500 13px/1 var(--mono); color: var(--ink); background: var(--surface); border: 1px solid var(--faint); border-radius: 999px; padding: 8px 14px; cursor: pointer; }
  button:hover { border-color: var(--ink); } button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: clamp(24px, 5vw, 64px); align-items: center; }
  h1 { font-size: clamp(56px, 10vw, 128px); line-height: .9; letter-spacing: -.055em; font-weight: 750; text-wrap: balance; }
  h1 span { color: var(--accent); }
  .lede { margin-top: 22px; font-size: clamp(18px, 2.1vw, 22px); line-height: 1.4; color: var(--muted); max-width: 30ch; text-wrap: pretty; }
  .lede b { color: var(--ink); font-weight: 600; }
  figure { min-width: 0; }
  svg.scene { width: 100%; height: auto; display: block; overflow: visible; }
  .scene .frame { fill: var(--surface); stroke: var(--faint); stroke-width: 1.5; }
  .scene .base { fill: var(--faint); }
  .scene .tile { fill: var(--tile); }
  .scene .app { fill: var(--accent); }
  .scene .halo { fill: none; stroke: var(--accent); stroke-width: 1.5; opacity: .5; transform-box: fill-box; transform-origin: center; animation: halo 2.4s ease-out infinite; }
  @keyframes halo { from { transform: scale(1); opacity: .55; } to { transform: scale(1.35); opacity: 0; } }
  .scene .tunnel { fill: none; stroke: var(--accent); stroke-width: 2.5; stroke-linecap: round; stroke-dasharray: 2 10; animation: run 1s linear infinite; }
  .scene .rail { fill: none; stroke: color-mix(in srgb, var(--accent) 22%, transparent); stroke-width: 10; stroke-linecap: round; }
  @keyframes run { to { stroke-dashoffset: -12; } }
  .scene .you { fill: var(--surface); stroke: var(--ink); stroke-width: 1.5; }
  .scene text { font: 500 12px var(--mono); fill: var(--muted); }
  .scene .on { fill: #fff; font-weight: 600; }
  .scene .strong { fill: var(--ink); }
  .stats { display: flex; flex-wrap: wrap; gap: 10px 28px; font: 500 14px/1.4 var(--mono); color: var(--muted); border-top: 1px solid var(--faint); padding-top: 18px; }
  .stats b { color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
  footer { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font: 13px var(--mono); color: var(--muted); }
  footer a { color: inherit; } footer a:hover { color: var(--ink); }
  @media (max-width: 760px) { .hero { grid-template-columns: minmax(0, 1fr); } .lede { max-width: 36ch; } }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <span class="live"><i></i>Live</span>
    <span class="addr" id="url">https://…</span>
    <button id="copy" type="button">Copy URL</button>
  </header>

  <section class="hero">
    <div>
      <h1>Hello,<br><span>world.</span></h1>
      <p class="lede">Served by <b>one app</b> on someone's computer. It opened <b>its own tunnel</b> when it started.</p>
    </div>
    <figure aria-label="One app inside a computer, with its own tunnel out to your browser">
      <svg class="scene" viewBox="0 0 560 300" role="img">
        <!-- the computer -->
        <rect class="frame" x="8" y="14" width="330" height="214" rx="16"/>
        <rect class="base" x="-6" y="236" width="358" height="10" rx="5"/>
        <!-- other apps on it, idle -->
        <g>
          <rect class="tile" x="32" y="38" width="64" height="48" rx="9"/><rect class="tile" x="108" y="38" width="64" height="48" rx="9"/><rect class="tile" x="184" y="38" width="64" height="48" rx="9"/><rect class="tile" x="260" y="38" width="54" height="48" rx="9"/>
          <rect class="tile" x="32" y="98" width="64" height="48" rx="9"/><rect class="tile" x="108" y="98" width="64" height="48" rx="9"/><rect class="tile" x="184" y="98" width="64" height="48" rx="9"/>
          <rect class="tile" x="32" y="158" width="64" height="48" rx="9"/><rect class="tile" x="108" y="158" width="64" height="48" rx="9"/><rect class="tile" x="184" y="158" width="64" height="48" rx="9"/><rect class="tile" x="260" y="158" width="54" height="48" rx="9"/>
        </g>
        <!-- this app, and only this app, has a tunnel -->
        <path class="rail" d="M314 122 L 470 122"/>
        <path class="tunnel" d="M314 122 L 470 122"/>
        <rect class="halo" x="260" y="98" width="54" height="48" rx="9"/>
        <rect class="app" x="260" y="98" width="54" height="48" rx="9"/>
        <text class="on" x="287" y="126" text-anchor="middle">hello</text>
        <!-- you -->
        <circle class="you" cx="498" cy="122" r="28"/>
        <path d="M478 122h40M498 94a42 42 0 0 1 0 56M498 94a42 42 0 0 0 0 56" fill="none" stroke="currentColor" stroke-width="1.3" style="color: var(--ink)"/>
        <text x="404" y="104" text-anchor="middle">Asyx tunnel</text>
        <text class="strong" x="498" y="178" text-anchor="middle">you</text>
        <text x="173" y="274" text-anchor="middle">someone's computer</text>
      </svg>
    </figure>
  </section>

  <div class="stats">
    <span><b id="visits">–</b> visits</span>
    <span>tunnel up <b id="uptime">–</b></span>
    <span>round trip <b id="rtt">–</b></span>
    <span>stop the app and this address goes offline</span>
  </div>

  <footer>
    <span>Opened at startup with <a href="https://www.npmjs.com/package/@asyx/tunnel">@asyx/tunnel</a></span>
    <a href="https://www.asyx.ai">asyx.ai</a>
  </footer>
</div>
<script nonce="${nonce}">
  const $ = (id) => document.getElementById(id);
  const url = location.origin; $('url').textContent = url.replace(/^https?:\\/\\//, '');
  $('copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy URL'; }, 1500); } catch {} });
  const ago = (s) => s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm ' + (s % 60) + 's' : Math.floor(s / 3600) + 'h ' + Math.floor(s % 3600 / 60) + 'm';
  let up = null;
  async function tick() {
    const t0 = performance.now();
    try {
      const r = await fetch('/api/hello', { cache: 'no-store' }); const d = await r.json();
      $('rtt').textContent = Math.round(performance.now() - t0) + ' ms';
      $('visits').textContent = d.visits.toLocaleString(); up = d.uptimeSeconds; $('uptime').textContent = ago(up);
    } catch { $('rtt').textContent = 'offline'; }
  }
  setInterval(() => { if (up !== null) $('uptime').textContent = ago(++up); }, 1000);
  tick(); setInterval(tick, 5000);
</script>
</body>
</html>`;
}
