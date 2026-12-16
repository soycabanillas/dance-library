// Press and hold on touch screens (PHN-3): feeds touch pointer events to the pure state machine in
// shared/press.ts and carries out its effects. Mouse and keyboard are left alone (hover keeps working, THM-2).
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { HOLD_MS, PRESS_IDLE, pressStep, type PressInput } from '../shared/press.ts';

const isFinger = (e: { pointerType: string }) =>
  e.pointerType === 'touch' || e.pointerType === 'pen';
/** How long after lifting a click is still taken as part of the hold. */
const SWALLOW_MS = 800;

export function useHold(): {
  holding: boolean;
  handlers: {
    onPointerDown: (e: ReactPointerEvent) => void;
    onPointerMove: (e: ReactPointerEvent) => void;
    onPointerUp: (e: ReactPointerEvent) => void;
    onPointerCancel: (e: ReactPointerEvent) => void;
    onClickCapture: (e: ReactMouseEvent) => void;
    onContextMenu: (e: ReactMouseEvent) => void;
  };
} {
  const [holding, setHolding] = useState(false);
  const state = useRef(PRESS_IDLE);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swallowUntil = useRef(0);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const feed = useCallback((input: PressInput) => {
    const r = pressStep(state.current, input);
    state.current = r.state;
    for (const effect of r.effects) {
      if (effect === 'startTimer') {
        clear();
        timer.current = setTimeout(() => feed({ type: 'timer' }), HOLD_MS);
      } else if (effect === 'clearTimer') clear();
      else if (effect === 'showPreview') setHolding(true);
      else if (effect === 'hidePreview') setHolding(false);
      else swallowUntil.current = Date.now() + SWALLOW_MS;
    }
  }, []);
  useEffect(() => clear, []);

  return {
    holding,
    handlers: {
      onPointerDown: (e) => {
        if (isFinger(e)) feed({ type: 'down', x: e.clientX, y: e.clientY });
      },
      onPointerMove: (e) => {
        if (isFinger(e)) feed({ type: 'move', x: e.clientX, y: e.clientY });
      },
      onPointerUp: (e) => {
        if (isFinger(e)) feed({ type: 'up' });
      },
      onPointerCancel: (e) => {
        if (isFinger(e)) feed({ type: 'cancel' });
      },
      onClickCapture: (e) => {
        if (Date.now() < swallowUntil.current) {
          swallowUntil.current = 0;
          e.preventDefault();
          e.stopPropagation();
        }
      },
      // Android's long-press menu (open in new tab, copy link…) would cover the preview.
      onContextMenu: (e) => {
        if (state.current.phase !== 'idle' || Date.now() < swallowUntil.current) e.preventDefault();
      },
    },
  };
}
