import type { PickItem, PickOptions } from '@/core/plugin-api';
import { fuzzySearch } from '@/lib/fuzzy-search';

import type { PickRequest } from './types';
import type { OverlayStore } from './WorkbenchOverlaysContext';

let requestCount = 0;

/** Shows a searchable list, in place of one already showing, and waits for the user (`hd.ui.pick`). */
export function pickFromList<Item extends PickItem>(
  store: OverlayStore,
  { title, label = 'Search', empty = 'Nothing found.', items, back }: PickOptions<Item>,
): Promise<Item | null> {
  return new Promise((resolve, reject) => {
    const isShown = () => {
      const { picker } = store.getState();
      return picker?.mode === 'plugin' && picker.request === request;
    };
    // In a moment, so what was picked can show another list in place of this one.
    const closeSoon = () => setTimeout(() => {
      if (isShown()) store.controls.close('picker');
    });

    const request: PickRequest = {
      id: requestCount += 1,
      title,
      label,
      empty,
      picked: false,
      items: (query) => {
        try {
          return typeof items === 'function' ? items(query) : fuzzySearch(items, query, {
            primary: (item) => item.title,
            secondary: (item) => [item.detail, ...(item.keywords ?? [])],
          });
        } catch (error) {
          reject(error);
          closeSoon();
          return [];
        }
      },
      pick: (item) => {
        request.picked = true;
        resolve(item as Item);
        closeSoon();
      },
      back: back && {
        label: back.label,
        run: () => {
          request.picked = true;
          try {
            back.run();
          } catch (error) {
            reject(error);
          }
          closeSoon();
        },
      },
    };

    store.controls.set('picker', { mode: 'plugin', search: '', request });
    const unsubscribe = store.subscribe(() => {
      if (isShown()) return;
      unsubscribe();
      resolve(null);
    });
  });
}
