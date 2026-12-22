import type { Fence } from '@hackdesk/plugin';
import Papa from 'papaparse';

type Csv = { header: string[] | null; rows: string[][] };

export function showCsv({ text, info }: Fence, element: HTMLElement) {
  const { header, rows } = parseCsv(text, info);
  element.classList.add('hackdesk-csv');

  const table = document.createElement('table');
  table.createCaption().textContent = 'CSV preview';
  if (header) {
    const row = table.createTHead().insertRow();
    for (const cell of header) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = cell;
      row.append(th);
    }
  }
  const body = table.createTBody();
  for (const cells of rows) {
    const row = body.insertRow();
    for (const cell of cells) row.insertCell().textContent = cell;
  }

  const frame = document.createElement('div');
  frame.className = 'hackdesk-csv-frame';
  frame.append(table);
  element.append(frame);
}

/** `info` is HackMD's options for the table: `header="true"` and `delimiter=";"`. */
export function parseCsv(text: string, info: string): Csv {
  const options = parseOptions(info);
  const { data } = Papa.parse<string[]>(text.trim(), { delimiter: options.get('delimiter') || ',', skipEmptyLines: true });
  const rows = data
    .map((row) => row.map((cell) => cell.trim()))
    .filter((row) => row.some((cell) => cell.length > 0));
  const hasHeader = options.get('header')?.toLowerCase() === 'true' && rows.length > 0;
  return hasHeader ? { header: rows[0] ?? [], rows: rows.slice(1) } : { header: null, rows };
}

function parseOptions(info: string) {
  const options = new Map<string, string>();
  for (const [, name, doubleQuoted, singleQuoted, plain] of info.matchAll(/([A-Za-z][\w-]*)=(?:"([^"]*)"|'([^']*)'|([^\s]+))/g)) {
    options.set(name.toLowerCase(), doubleQuoted ?? singleQuoted ?? plain ?? '');
  }
  return options;
}
