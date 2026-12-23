/** The frame Home paints first, so the window shows no other colour while the workbench loads. */
export function HomeFallback() {
  return <div aria-hidden="true" data-testid="home-loading" className="app-chrome h-dvh bg-(--background-chrome)" />;
}
