import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Applies a state update as a view transition, so elements that share a
 * view-transition-name (see App.css) move from their old place to their new one.
 *
 * @param {Function} update - Sets the state.
 * @param {Element} [from] - Element that turns into the one matching toSelector.
 * @param {string} [toSelector] - Last match in the updated page.
 * @returns {Promise<void>} Resolves once the update is applied, before the animation ends.
 */
export async function withTransition(update, from, toSelector) {
  if (!document.startViewTransition || prefersReducedMotion()) {
    flushSync(update);
    return;
  }
  let to;
  if (from) from.style.viewTransitionName = 'moving';
  const transition = document.startViewTransition(() => {
    flushSync(update);
    if (!from) return;
    from.style.viewTransitionName = '';
    to = [...document.querySelectorAll(toSelector)].at(-1);
    if (to) to.style.viewTransitionName = 'moving';
  });
  transition.ready.catch(() => {}); // The browser skips the animation when the tab is hidden

  // The browser ignores clicks on whatever is animating, so finish early and pass the click on
  const passClick = (event) => {
    if (event.target !== document.documentElement) return;
    transition.skipTransition();
    transition.finished.then(() => requestAnimationFrame(() => {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('button, a, textarea');
      target?.focus();
      target?.click();
    }));
  };
  document.addEventListener('click', passClick);
  transition.finished.finally(() => {
    document.removeEventListener('click', passClick);
    if (to) to.style.viewTransitionName = '';
  });
  await transition.updateCallbackDone;
}

/** Resolves once a new question has moved into its place. */
export const questionSettled = () => new Promise((resolve) => setTimeout(resolve, prefersReducedMotion() ? 0 : 450));

/**
 * Text arrives from the model in uneven bursts. Returns the part to show now,
 * catching up a little each frame so it reads as a steady flow.
 */
export function useSmoothText(text) {
  const [length, setLength] = useState(text.length);

  useEffect(() => {
    if (length >= text.length) return;
    const frame = requestAnimationFrame(() => setLength(length + Math.ceil((text.length - length) / 14)));
    return () => cancelAnimationFrame(frame);
  }, [text, length]);

  return prefersReducedMotion() ? text : text.slice(0, length);
}

/**
 * Keeps a scrolling area at its end while the content grows, until the reader scrolls up.
 *
 * @param {boolean} isActive - Whether there is a chat to follow. The start screen is read from the top.
 * @returns {{scrollRef, contentRef, isAway: boolean, follow: Function}} Refs for the scrolling
 *   area and its content, whether the end is out of view, and a function that returns to it.
 */
export function useFollowScroll(isActive) {
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const followRef = useRef(null);
  const [isAway, setIsAway] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!isActive) {
      el.scrollTop = 0;
      return;
    }
    el.scrollTop = el.scrollHeight; // A chat restored after a reload opens at its end
    let isFollowing = true;
    let frame = null;
    let lastTime = 0;
    let lastTop = el.scrollTop;
    const gap = () => el.scrollHeight - el.clientHeight - el.scrollTop;

    const step = (time) => {
      frame = null;
      const remaining = gap();
      if (!isFollowing || remaining < 1) return;
      const share = prefersReducedMotion() ? 1 : 1 - Math.exp(-(time - lastTime) / 90);
      lastTime = time;
      el.scrollTop += Math.ceil(remaining * share);
      frame = requestAnimationFrame(step);
    };
    const start = () => {
      if (frame !== null) return;
      lastTime = performance.now();
      frame = requestAnimationFrame(step);
    };
    const handleScroll = () => {
      if (el.scrollTop < lastTop && gap() > 40) isFollowing = false;
      else if (gap() < 40) isFollowing = true;
      lastTop = el.scrollTop;
      setIsAway(!isFollowing && gap() > 120);
    };
    followRef.current = () => {
      isFollowing = true;
      start();
    };

    const observer = new ResizeObserver(start);
    observer.observe(contentRef.current);
    observer.observe(el);
    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', handleScroll);
      cancelAnimationFrame(frame);
      followRef.current = null;
    };
  }, [isActive]);

  const follow = () => {
    setIsAway(false);
    followRef.current?.();
  };
  return { scrollRef, contentRef, isAway: isActive && isAway, follow };
}
