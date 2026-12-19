import type { Rectangle } from 'electron';

type Size = Pick<Rectangle, 'width' | 'height'>;

/** The smallest main window the layout is made for. */
const MAIN_WINDOW_MIN_SIZE: Size = { width: 900, height: 620 };

/**
 * The main window's minimum size on a work area: the layout's minimum, or the whole work area where
 * that is smaller. Display scaling shrinks a screen in window units: a 1920×1080 screen at 200% is
 * 960×540, less any panel, and a window held taller than that would hang off the bottom.
 */
export function mainWindowMinimumSize(workArea: Size): Size {
  return {
    width: Math.min(MAIN_WINDOW_MIN_SIZE.width, workArea.width),
    height: Math.min(MAIN_WINDOW_MIN_SIZE.height, workArea.height),
  };
}

/** A window of `size` centered in the work area, shrunk to fit it if it is larger. */
export function centerInWorkArea(size: Size, workArea: Rectangle): Rectangle {
  const width = Math.min(size.width, workArea.width);
  const height = Math.min(size.height, workArea.height);
  return {
    width,
    height,
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
  };
}

/**
 * Shrinks bounds larger than the work area to fit it, lining them up with its edge on the axis that
 * shrank. Bounds that already fit keep their place, even partly off the work area.
 */
export function fitToWorkArea(bounds: Rectangle, workArea: Rectangle): Rectangle {
  const width = Math.min(bounds.width, workArea.width);
  const height = Math.min(bounds.height, workArea.height);
  return {
    width,
    height,
    x: width < bounds.width ? workArea.x : bounds.x,
    y: height < bounds.height ? workArea.y : bounds.y,
  };
}

/**
 * Where Quick Hack opens: centered across the work area and a little above its middle (18% down, at
 * least 48px). On a work area too small for that, it moves up, and shrinks only if it still does not
 * fit, so the popup never hangs off the bottom.
 */
export function quickCaptureBounds(size: Size, workArea: Rectangle): Rectangle {
  const width = Math.min(size.width, workArea.width);
  const height = Math.min(size.height, workArea.height);
  const offset = Math.max(48, Math.round(workArea.height * 0.18));
  return {
    width,
    height,
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.min(offset, workArea.height - height),
  };
}
