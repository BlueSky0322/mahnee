// The drawing behind Where it went: a ring of the month's categories, and the callouts
// beside it naming the bigger slices with their share, each joined to its slice by a short
// line. Callouts sit in two columns, left and right of the ring, pushed apart so none
// overlaps another and all stay inside the drawing. Shares are worked in whole numbers;
// the angles only draw them.

/** The drawing's size and the ring's middle, outer and inner radius, in its own units */
export const CHART = { width: 360, height: 236, cx: 180, cy: 118, outer: 70, inner: 46 };

/** How far a picked slice stands out from the ring */
export const PULL = 7;

/** How far apart two callouts' first lines sit, and how far in from the top and bottom */
const GAP = 26;
const EDGE = 14;

/** A slice of the ring: from and to how far round, as fractions of the whole */
export interface Turn {
  id: string;
  from: number;
  to: number;
}

/** A point `r` from the ring's middle, `turn` of the way round from the top, clockwise */
export function pointAt(r: number, turn: number, dx = 0, dy = 0) {
  const angle = turn * 2 * Math.PI - Math.PI / 2;
  return { x: CHART.cx + dx + r * Math.cos(angle), y: CHART.cy + dy + r * Math.sin(angle) };
}

const xy = (p: { x: number; y: number }) => `${p.x.toFixed(3)} ${p.y.toFixed(3)}`;

/** The ring's part from `from` to `to`, moved out by `pull` along its middle */
export function arcPath(from: number, to: number, pull = 0) {
  const middle = pointAt(pull, (from + to) / 2);
  const [dx, dy] = [middle.x - CHART.cx, middle.y - CHART.cy];
  const large = to - from > 0.5 ? 1 : 0;
  const { outer, inner } = CHART;
  return [
    `M ${xy(pointAt(outer, from, dx, dy))}`,
    `A ${outer} ${outer} 0 ${large} 1 ${xy(pointAt(outer, to, dx, dy))}`,
    `L ${xy(pointAt(inner, to, dx, dy))}`,
    `A ${inner} ${inner} 0 ${large} 0 ${xy(pointAt(inner, from, dx, dy))}`,
    'Z',
  ].join(' ');
}

/**
 * A share to one decimal, "34.2%", rounded half up in whole numbers; "under 0.1%" for a
 * slice too small to show
 */
export function shareTenths(cents: number, totalCents: number): string {
  if (totalCents <= 0) return '0%';
  const [p, w] = [BigInt(cents), BigInt(totalCents)];
  const tenths = (p * 2000n + w) / (2n * w);
  if (tenths === 0n && cents > 0) return 'under 0.1%';
  return `${tenths / 10n}.${tenths % 10n}%`;
}

/** Whether a slice is big enough for a callout of its own: 5% of the whole or more */
export const bigEnough = (cents: number, totalCents: number) =>
  BigInt(cents) * 20n >= BigInt(totalCents);

/** At most this many slices get a callout of their own; the rest share "Other small" */
const MOST_CALLOUTS = 7;

/** A slice with what it's worth, largest first as the ring draws them */
export interface Part extends Turn {
  name: string;
  cents: number;
}

/** What a callout says and which slices it points at */
export interface Callout {
  /** The slice's id, or "small" for the small ones together */
  id: string;
  name: string;
  share: string;
  from: number;
  to: number;
}

/**
 * The callouts for `parts` (largest first): each part of 5% or more, up to seven, then the
 * rest together as "Other small", which lie together at the ring's end
 */
export function callouts(parts: readonly Part[], totalCents: number): Callout[] {
  const own = parts.filter((p) => bigEnough(p.cents, totalCents)).slice(0, MOST_CALLOUTS);
  const rest = parts.slice(own.length);
  const out: Callout[] = own.map((p) => ({
    id: p.id,
    name: p.name,
    share: shareTenths(p.cents, totalCents),
    from: p.from,
    to: p.to,
  }));
  if (rest.length > 0) {
    const cents = rest.reduce((sum, p) => sum + p.cents, 0);
    out.push({
      id: 'small',
      name: rest.length === 1 ? rest[0].name : 'Other small',
      share: shareTenths(cents, totalCents),
      from: rest[0].from,
      to: rest[rest.length - 1].to,
    });
  }
  return out;
}

/** Where a callout's words go, and the line from its slice to them */
export interface Placed extends Callout {
  side: 'left' | 'right';
  /** The line's points: on the slice's edge, a bend just outside it, beside the words */
  line: { x: number; y: number }[];
  /** The first line's baseline; the share sits under it */
  x: number;
  y: number;
}

/** A name short enough for its column: twelve characters, then an ellipsis */
export const shortName = (name: string) =>
  [...name].length > 12 ? `${[...name].slice(0, 11).join('').trimEnd()}…` : name;

/**
 * Lays callouts out beside the ring: each on the side its slice's middle faces, in the
 * order they sit top to bottom, at least GAP apart and inside the drawing
 */
export function placeCallouts(list: readonly Callout[]): Placed[] {
  const { outer, cx, height } = CHART;
  const placed = list.map((c) => {
    const middle = (c.from + c.to) / 2;
    const edge = pointAt(outer + 2, middle);
    const bend = pointAt(outer + 14, middle);
    const side: 'left' | 'right' = edge.x < cx ? 'left' : 'right';
    return { ...c, side, edge, bend, y: bend.y + 4 };
  });
  for (const side of ['left', 'right'] as const) {
    const column = placed.filter((p) => p.side === side).sort((a, b) => a.y - b.y);
    const top = EDGE + 6;
    const bottom = height - EDGE - 12;
    // Down from the top, then back up from the bottom, so all fit and none overlap
    for (let i = 0; i < column.length; i++) {
      column[i].y = Math.max(column[i].y, i === 0 ? top : column[i - 1].y + GAP);
    }
    for (let i = column.length - 1; i >= 0; i--) {
      column[i].y = Math.min(column[i].y, i === column.length - 1 ? bottom : column[i + 1].y - GAP);
    }
  }
  return placed.map(({ edge, bend, ...p }) => {
    const x = p.side === 'left' ? cx - outer - 26 : cx + outer + 26;
    const end = { x: p.side === 'left' ? x + 4 : x - 4, y: p.y - 4 };
    return { ...p, x, line: [edge, bend, end] };
  });
}
