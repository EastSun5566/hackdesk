import { dialog, type BrowserWindow, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron';

/**
 * The order to show a dialog's buttons in, as indexes of `options.buttons`. Callers list the main
 * action first and Cancel last, which Windows shows from left to right and macOS from right to left.
 * GTK also goes from left to right, but GNOME wants Cancel first and the main action last.
 * https://developer.gnome.org/hig/patterns/feedback/dialogs.html
 */
function buttonOrder({ buttons = [], cancelId }: MessageBoxOptions, platform: NodeJS.Platform) {
  const order = buttons.map((_, index) => index);
  if (platform !== 'linux' || cancelId === undefined) return order;
  return [cancelId, ...order.filter((index) => index !== cancelId).reverse()];
}

/** Shows a message box with its buttons in the system's order. `response` is an index of the given `buttons`. */
export async function showMessageBox(
  window: BrowserWindow | null | undefined,
  options: MessageBoxOptions,
  platform: NodeJS.Platform = process.platform,
): Promise<MessageBoxReturnValue> {
  const order = buttonOrder(options, platform);
  const shown: MessageBoxOptions = {
    ...options,
    buttons: options.buttons && order.map((index) => options.buttons![index]!),
    defaultId: options.defaultId === undefined ? undefined : order.indexOf(options.defaultId),
    cancelId: options.cancelId === undefined ? undefined : order.indexOf(options.cancelId),
  };
  const result = await (window ? dialog.showMessageBox(window, shown) : dialog.showMessageBox(shown));
  return { ...result, response: order[result.response] ?? result.response };
}
