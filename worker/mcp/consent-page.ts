import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import { connectionDocument, escapeHtml } from './connection-document';
import { READ_SCOPE, WRITE_SCOPE } from './scopes';

function page(status: number, title: string, body: string, headers = new Headers()) {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  return new Response(connectionDocument(title, body), { status, headers });
}

export function problem(status: number, message: string) {
  return page(
    status,
    'Unable to connect to Mahnee',
    `<h1>Unable to connect</h1><p>${escapeHtml(message)}</p>`,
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
    <h1>Connect <bdi>${escapeHtml(details.clientName)}</bdi>?</h1>
    <dl class="identity"><div><dt>Signed in as</dt><dd><bdi>${escapeHtml(email)}</bdi></dd></div>
      <div><dt>Access goes to</dt><dd><bdi dir="ltr">${escapeHtml(details.redirectHost)}</bdi>${details.redirectIsLoopback ? ' (on this device)' : ''}</dd></div></dl>
    <form method="post" action="/oauth/authorize">
      <input type="hidden" name="handle" value="${escapeHtml(handle)}">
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
