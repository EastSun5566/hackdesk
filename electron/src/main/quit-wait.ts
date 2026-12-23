const LONGEST_WAIT_MS = 10_000;

/**
 * Lets a save that is running finish before HackDesk quits. The handler gives true when quitting has to wait,
 * and `quit` is called again once the work is done or has taken too long.
 */
export function createQuitWait({ getWork, quit }: { getWork: () => Promise<unknown> | null; quit: () => void }) {
  let isWaiting = false;
  let isOver = false;
  return (event: { preventDefault: () => void }) => {
    const work = isOver ? null : getWork();
    if (!work) return false;
    event.preventDefault();
    if (isWaiting) return true;
    isWaiting = true;
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<void>((resolve) => { timer = setTimeout(resolve, LONGEST_WAIT_MS); });
    void Promise.race([work, tooLong]).finally(() => {
      clearTimeout(timer);
      isOver = true;
      quit();
    });
    return true;
  };
}
