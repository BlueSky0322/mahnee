import { MARK_PATH } from '../../shared/mahnee-mark';

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function connectionDocument(title: string, body: string, mainClass?: 'connections') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title><link rel="stylesheet" href="/consent.css"></head><body>
    <main${mainClass ? ` class="${mainClass}"` : ''}>
    <div class="brand"><svg viewBox="0 0 256 256" aria-hidden="true" focusable="false">
      <rect class="tile" width="256" height="256" rx="56"/><path class="mark" fill-rule="evenodd" d="${MARK_PATH}"/>
    </svg>Mahnee</div>${body}</main></body></html>`;
}
