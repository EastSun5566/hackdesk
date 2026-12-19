import { describe, expect, it } from 'vitest';
import { centerInWorkArea, fitToWorkArea, mainWindowMinimumSize, quickCaptureBounds } from './window-geometry';

// A 1920×1080 screen at 100% and at 200% display scaling, as windows measure them.
const fullHd = { x: 0, y: 0, width: 1920, height: 1080 };
const fullHdAt200 = { x: 0, y: 0, width: 960, height: 540 };

describe('main window minimum size', () => {
  it('is the layout minimum where the screen has room', () => {
    expect(mainWindowMinimumSize(fullHd)).toEqual({ width: 900, height: 620 });
  });

  it('never exceeds the work area', () => {
    expect(mainWindowMinimumSize(fullHdAt200)).toEqual({ width: 900, height: 540 });
    expect(mainWindowMinimumSize({ width: 800, height: 500 })).toEqual({ width: 800, height: 500 });
  });
});

describe('centering a window', () => {
  it('centers a window that fits', () => {
    expect(centerInWorkArea({ width: 1180, height: 760 }, { x: 100, y: 30, width: 1920, height: 1050 }))
      .toEqual({ x: 470, y: 175, width: 1180, height: 760 });
  });

  it('shrinks a larger window to the work area instead of pushing its title bar off screen', () => {
    expect(centerInWorkArea({ width: 1180, height: 760 }, fullHdAt200)).toEqual(fullHdAt200);
    expect(centerInWorkArea({ width: 1180, height: 760 }, { x: 0, y: 32, width: 1280, height: 688 }))
      .toEqual({ x: 50, y: 32, width: 1180, height: 688 });
  });
});

describe('fitting saved bounds', () => {
  it('leaves bounds that fit where they are', () => {
    const bounds = { x: -40, y: 200, width: 1000, height: 700 };
    expect(fitToWorkArea(bounds, fullHd)).toEqual(bounds);
  });

  it('shrinks bounds larger than the work area onto it', () => {
    expect(fitToWorkArea({ x: 200, y: 120, width: 1180, height: 760 }, fullHdAt200)).toEqual(fullHdAt200);
    expect(fitToWorkArea({ x: 20, y: 120, width: 900, height: 760 }, fullHdAt200))
      .toEqual({ x: 20, y: 0, width: 900, height: 540 });
  });
});

describe('placing Quick Hack', () => {
  const popup = { width: 480, height: 320 };

  it('opens centered across and 18% down where there is room', () => {
    expect(quickCaptureBounds(popup, fullHd)).toEqual({ x: 720, y: 194, width: 480, height: 320 });
  });

  it('moves up instead of hanging off the bottom of a small work area', () => {
    // A 1920×1080 screen at 300% is 640×360 in window units.
    expect(quickCaptureBounds(popup, { x: 0, y: 0, width: 640, height: 360 }))
      .toEqual({ x: 80, y: 40, width: 480, height: 320 });
  });

  it('shrinks to a work area smaller than the popup', () => {
    expect(quickCaptureBounds(popup, { x: 0, y: 30, width: 400, height: 300 }))
      .toEqual({ x: 0, y: 30, width: 400, height: 300 });
  });
});
