// Swiping Activity's list sideways on a phone or tablet moves between the person's months:
// right to the one before, left to the one after (never past this one). Only a clearly
// sideways swipe counts: far enough, much more across than down, and started away from the
// screen's edges, where the phone's own Back gesture lives.

/** How far across a finger moves before it counts as a swipe, in CSS pixels */
export const SWIPE_DISTANCE = 60;
/** How many times further across than down it moves, at least */
export const SWIPE_SLANT = 1.5;
/** How far in from either edge of the screen a swipe starts, so the phone's Back keeps it */
export const SWIPE_EDGE = 24;

export interface SwipePoint {
  x: number;
  y: number;
}

/**
 * Which way months move for a finger that went from `from` to `to` on a screen `width`
 * wide: -1 to the month before, 1 to the month after, or 0 for no swipe
 */
export function monthSwipe(from: SwipePoint, to: SwipePoint, width: number): -1 | 0 | 1 {
  if (from.x < SWIPE_EDGE || from.x > width - SWIPE_EDGE) return 0;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < SWIPE_SLANT * Math.abs(dy)) return 0;
  return dx > 0 ? -1 : 1;
}
