import { describe, expect, test } from 'vitest';
import { SWIPE_DISTANCE, SWIPE_EDGE, monthSwipe } from './month-swipe';

// Which way a finger's path moves Activity's months, on a 390px-wide phone

const WIDTH = 390;
const at = (x: number, y = 300) => ({ x, y });

describe('a swipe across Activity', () => {
  test('right goes to the month before, left to the month after', () => {
    expect(monthSwipe(at(100), at(200), WIDTH)).toBe(-1);
    expect(monthSwipe(at(300), at(200), WIDTH)).toBe(1);
  });

  test('too short a move is no swipe, just past the distance is', () => {
    expect(monthSwipe(at(100), at(100 + SWIPE_DISTANCE - 1), WIDTH)).toBe(0);
    expect(monthSwipe(at(100), at(100 + SWIPE_DISTANCE), WIDTH)).toBe(-1);
  });

  test('a move mostly down, or only slightly across, is scrolling', () => {
    expect(monthSwipe(at(100, 100), at(180, 400), WIDTH)).toBe(0);
    // 80 across against 60 down is under one and a half times
    expect(monthSwipe(at(100, 100), at(180, 160), WIDTH)).toBe(0);
    expect(monthSwipe(at(100, 100), at(190, 160), WIDTH)).toBe(-1);
  });

  test("a swipe from either edge is the phone's own Back, never a month", () => {
    expect(monthSwipe(at(SWIPE_EDGE - 1), at(200), WIDTH)).toBe(0);
    expect(monthSwipe(at(WIDTH - SWIPE_EDGE + 1), at(200), WIDTH)).toBe(0);
    expect(monthSwipe(at(SWIPE_EDGE), at(200), WIDTH)).toBe(-1);
  });
});
