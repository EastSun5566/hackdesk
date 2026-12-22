import type { ViewComponent } from '@hackdesk/plugin';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';

import { parseSlides } from './deck';
import { playSlides, type SlidePlace, type SlidePlayer } from './player';

function readPlace(state: unknown): SlidePlace {
  const { h, v } = (state ?? {}) as Partial<Record<keyof SlidePlace, unknown>>;
  return { h: Number.isInteger(h) ? h as number : 0, v: Number.isInteger(v) ? v as number : 0 };
}

export const SlidesView: ViewComponent = ({ document: note, state, setState }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<SlidePlayer | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Drawing every slide takes longer than a key press, so typing in another pane doesn't wait for it.
  const text = useDeferredValue(note.text);
  const deck = useMemo(() => parseSlides(text), [text]);
  const latest = useRef({ deck, state });
  useEffect(() => {
    latest.current = { deck, state };
  });

  // Typing changes the slides; a new theme or option needs a new player.
  const setup = JSON.stringify([deck.theme, deck.options, deck.lang]);
  useEffect(() => {
    const player = playSlides(hostRef.current!, latest.current.deck, readPlace(latest.current.state), {
      onMove: setState,
      onError: setError,
    });
    playerRef.current = player;
    return () => player.stop();
  }, [setup, setState]);
  useEffect(() => playerRef.current?.show(deck), [deck]);

  if (error) throw error;
  return <div ref={hostRef} role="group" aria-label="Slides" tabIndex={0} className="relative min-w-0 flex-1 outline-none" />;
};
