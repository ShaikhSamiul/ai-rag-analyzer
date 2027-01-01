import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let running = null; // Resolves when the last view transition ends

/**
 * Applies a state update as a view transition, so elements that share a
 * view-transition-name (see App.css) move from their old place to their new one.
 *
 * @param {Function} update - Sets the state.
 * @param {Element} [from] - Element that turns into the one matching toSelector.
 * @param {string} [toSelector] - Last match in the updated page.
 * @param {Function} [findSheet] - Resolves to the element that the sheet on the start screen turns into, or to null.
 * @returns {Promise<void>} Resolves once the update is applied, before the animation ends.
 */
export async function withTransition(update, from, toSelector, findSheet) {
  if (!document.startViewTransition || prefersReducedMotion()) {
    flushSync(update);
    return;
  }
  const named = []; // Elements in the updated page that something else moves to
  const name = (element, transitionName) => {
    if (!element) return;
    element.style.viewTransitionName = transitionName;
    named.push(element);
  };
  if (from) from.style.viewTransitionName = 'moving';
  const transition = document.startViewTransition(async () => {
    flushSync(update);
    if (from) {
      from.style.viewTransitionName = '';
      name([...document.querySelectorAll(toSelector)].at(-1), 'moving');
    }
    name(await findSheet?.(), 'sheet');
  });
  transition.ready.catch(() => {}); // The browser skips the animation when the tab is hidden
  running = transition.finished.catch(() => {});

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
    for (const element of named) element.style.viewTransitionName = '';
  });
  await transition.updateCallbackDone;
}

/** Resolves once no view transition is running. */
export async function transitionEnded() {
  for (let last = null; last !== running;) {
    last = running;
    await last;
  }
}

/**
 * Waits up to a second for the viewer beside the chat to open, and resolves to one of its pages.
 * To null if the top of that page isn't in view, or there is no viewer, as on a phone.
 */
export async function findPage(number) {
  if (!document.querySelector('.has-panel')) return null;
  // It scrolls to its marks, but has none if the PDF came without an introduction
  const isOpen = () => document.querySelector(document.querySelector('.cited') ? '.pdf-mark' : '.pdf-paper');
  for (let tries = 0; tries < 50 && !isOpen(); tries++) await new Promise((resolve) => setTimeout(resolve, 20));

  const page = document.querySelector(`.pdf-page[data-page="${number}"] .pdf-paper`);
  if (!page) return null;
  const { top } = page.getBoundingClientRect();
  return top >= page.closest('.passages-body').getBoundingClientRect().top && top < window.innerHeight / 2 ? page : null;
}

/** The page in the middle of the viewer beside the chat, if that is open. */
export function pageInView() {
  const view = document.querySelector('.has-panel .passages-body')?.getBoundingClientRect();
  if (!view) return undefined;
  const middle = view.top + view.height / 2;
  return [...document.querySelectorAll('.pdf-page')].find((page) => page.getBoundingClientRect().bottom > middle);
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
