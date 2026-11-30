import type { RefObject } from 'react';
import { useEffect } from 'react';

// A full-screen layer on a phone, put back in place once the on-screen keyboard goes. While
// the keyboard is up the page is shorter (Android resizes it for the keyboard, see
// interactive-widget in index.html) and the browser scrolls whatever holds the layer, and
// the window, to keep the field in view; a finger dragging a list past its end scrolls them
// too. Nothing scrolls them back when the keyboard closes, so the layer would stay pushed up
// with an empty band under it. Where everything holding the layer stood as a text field was
// first focused is kept, and put back once the keyboard has closed (the screen as tall as it
// was) or the field is left.

/** A field that brings up the keyboard */
const isTextField = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement &&
    !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file'].includes(
      el.type,
    )) ||
  (el instanceof HTMLElement && el.isContentEditable);

const screenHeight = () => window.visualViewport?.height ?? window.innerHeight;

export function useKeyboardSettle(root: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const layer = root.current;
    if (!on || layer == null) return;
    // The tallest the screen has been while open: the keyboard is down at that height
    let full = screenHeight();
    let kept: { y: number; tops: [HTMLElement, number][] } | null = null;
    const typing = () => {
      const active = document.activeElement;
      return isTextField(active) && layer.contains(active);
    };
    const keep = () => {
      const tops: [HTMLElement, number][] = [];
      for (let el = layer.parentElement; el != null; el = el.parentElement) {
        tops.push([el, el.scrollTop]);
      }
      kept = { y: window.scrollY, tops };
    };
    const putBack = () => {
      if (kept == null) return;
      for (const [el, top] of kept.tops) if (el.scrollTop !== top) el.scrollTop = top;
      if (window.scrollY !== kept.y) window.scrollTo(0, kept.y);
      kept = null;
    };
    const onFocusIn = (e: FocusEvent) => {
      if (kept == null && isTextField(e.target as Element)) keep();
    };
    // Left for nothing else that types: once focus has settled, the keyboard is going
    let leaving = 0;
    const onFocusOut = () => {
      clearTimeout(leaving);
      leaving = window.setTimeout(() => {
        if (!typing()) putBack();
      }, 0);
    };
    const onResize = () => {
      const height = screenHeight();
      if (height < full - 1) return;
      full = height;
      // Closed with the field still focused (Android's Back): put back, and keep again for
      // the keyboard coming up once more
      putBack();
      if (typing()) keep();
    };
    const viewport = window.visualViewport;
    layer.addEventListener('focusin', onFocusIn);
    layer.addEventListener('focusout', onFocusOut);
    viewport?.addEventListener('resize', onResize);
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(leaving);
      layer.removeEventListener('focusin', onFocusIn);
      layer.removeEventListener('focusout', onFocusOut);
      viewport?.removeEventListener('resize', onResize);
      window.removeEventListener('resize', onResize);
    };
  }, [root, on]);
}

/**
 * A finger dragging a phone's sheet puts the keyboard away, as a phone's own lists do, so the
 * field never scrolls out of sight with the keyboard still up
 */
export function blurOnDrag(e: { currentTarget: HTMLElement }) {
  const active = document.activeElement;
  if (isTextField(active) && e.currentTarget.contains(active)) active.blur();
}
