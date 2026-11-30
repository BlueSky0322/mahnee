import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import { MARK_PATH } from '../../shared/mahnee-mark';
import { READ_SCOPE, WRITE_SCOPE } from './scopes';

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const styles = `
  :root {
    color-scheme: light dark;
    --ground: #f3f1ec;
    --surface: #fff;
    --ink: #15161a;
    --muted: #66665f;
    --line: #d3cec2;
    --accent: #2d4bd8;
    --on-accent: #fff;
    --tint: #f2f4fc;
    font: 100%/1.45 system-ui, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --ground: #0f1012;
      --surface: #18191c;
      --ink: #edece7;
      --muted: #aaa9a2;
      --line: #3a3b41;
      --accent: #93a5ff;
      --on-accent: #0f1012;
      --tint: #1f2440;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    min-height: 100svh;
    padding: 1.5rem;
    display: flex;
    background: var(--ground);
    color: var(--ink);
  }
  main {
    width: min(100%, 30rem);
    min-width: 0;
    margin: auto;
    padding: 2rem;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 1.25rem;
    overflow-wrap: anywhere;
  }
  .brand { display: flex; align-items: center; gap: .55rem; font-weight: 700; }
  .brand svg { width: 1.9rem; height: 1.9rem; }
  .tile { fill: var(--accent); }
  .mark { fill: var(--on-accent); }
  h1 { margin: 1.25rem 0 .85rem; font-size: 1.8rem; letter-spacing: -.035em; line-height: 1.15; }
  dl { margin: 0; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: .25rem .8rem; font-size: .9rem; }
  dt, small, .notice { color: var(--muted); }
  dd { margin: 0; font-weight: 550; }
  fieldset { min-width: 0; margin: 1.4rem 0 0; padding: 0; border: 0; }
  legend { margin-bottom: .5rem; padding: 0; font-size: .9rem; font-weight: 650; }
  .choices { border: 1px solid var(--line); border-radius: .8rem; }
  label {
    display: flex; align-items: center; justify-content: space-between; gap: 1rem;
    min-height: 3.5rem; padding: .75rem .9rem; cursor: pointer;
  }
  label:first-child { border-radius: .75rem .75rem 0 0; }
  label + label { border-top: 1px solid var(--line); border-radius: 0 0 .75rem .75rem; }
  label:has(input:checked) { background: var(--tint); }
  label strong { font-weight: 620; }
  small { display: block; font-size: .84rem; margin-top: .125rem; }
  input[type=checkbox] { flex: none; width: 1.2rem; height: 1.2rem; margin: 0; accent-color: var(--accent); cursor: pointer; }
  .notice { font-size: .83rem; margin: .9rem 0 1.3rem; }
  .actions { display: grid; grid-template-columns: 1fr 1.5fr; gap: .65rem; }
  button {
    padding: .65rem 1rem; min-height: 44px; border: 1px solid var(--line); border-radius: 999px;
    background: var(--surface); color: var(--ink); font: inherit; font-size: .94rem; font-weight: 600; cursor: pointer;
  }
  .allow { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
  @media (hover: hover) {
    button:hover { border-color: currentColor; }
    .allow:hover { filter: brightness(.92); border-color: var(--accent); }
  }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  @media (max-width: 32rem) {
    body { padding: 1rem; background: var(--surface); }
    main { margin: auto; padding: .75rem .25rem; border: 0; }
  }
  @media (forced-colors: active) {
    .tile { fill: CanvasText; }
    .mark { fill: Canvas; }
    :focus-visible { outline-color: Highlight; }
  }
`;

function page(status: number, title: string, body: string, headers = new Headers()) {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title><style>${styles}</style></head><body><main>
    <div class="brand"><svg viewBox="0 0 256 256" aria-hidden="true" focusable="false">
      <rect class="tile" width="256" height="256" rx="56"/><path class="mark" fill-rule="evenodd" d="${MARK_PATH}"/>
    </svg>Mahnee</div>${body}</main></body></html>`,
    { status, headers },
  );
}

export function problem(status: number, message: string) {
  return page(
    status,
    'Unable to connect to Mahnee',
    `<h1>Unable to connect</h1><p>${escape(message)}</p>`,
  );
}

export function consentPage(
  details: ConsentDescription,
  email: string,
  handle: string,
  headers: Headers,
) {
  return page(
    200,
    'Connect to Mahnee',
    `
    <h1>Connect <bdi>${escape(details.clientName)}</bdi>?</h1>
    <dl><dt>Access goes to</dt><dd><bdi dir="ltr">${escape(details.redirectHost)}</bdi>${details.redirectIsLoopback ? ' (on this device)' : ''}</dd>
      <dt>Signed in as</dt><dd><bdi>${escape(email)}</bdi></dd></dl>
    <form method="post" action="/oauth/authorize">
      <input type="hidden" name="handle" value="${escape(handle)}">
      <fieldset><legend>Permissions</legend><div class="choices">
        <label><span><strong id="read">Read ledger</strong><small id="read-detail">View accounts, balances, categories, transactions and monthly summaries.</small></span>
          <input type="checkbox" name="scope" value="${READ_SCOPE}" aria-labelledby="read" aria-describedby="read-detail" checked></label>
        <label><span><strong id="write">Add expenses</strong><small id="write-detail">Record spending and update account balances.</small></span>
          <input type="checkbox" name="scope" value="${WRITE_SCOPE}" aria-labelledby="write" aria-describedby="write-detail"></label>
      </div></fieldset>
      <p class="notice">Apps choose their own names. Only allow access if you started this connection.</p>
      <div class="actions"><button type="submit" name="decision" value="deny">Deny</button>
        <button class="allow" type="submit" name="decision" value="approve">Allow access</button></div>
    </form>`,
    headers,
  );
}
