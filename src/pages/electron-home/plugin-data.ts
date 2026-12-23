import { createPluginDataCopy } from '@/core/plugin-data-copy';
import { getDesktopAPI } from '@/lib/desktop-api';

/** This window's copy of what plugins keep. */
const copy = createPluginDataCopy((update) => getDesktopAPI()?.plugins?.setData?.(update) ?? null);

export const pluginData = copy.store;
export const loadPluginData = copy.load;
export const receivePluginData = copy.receive;
