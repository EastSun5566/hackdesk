import { describe, expect, it } from 'vitest';

import { parseCsv, showCsv } from './csv';

describe('CSV fences', () => {
  it('reads the options HackMD notes give a table, however they are quoted', () => {
    const table = { header: ['a', 'b'], rows: [['1', '2']] };
    expect(parseCsv('a;b\n1;2', 'header="true" delimiter=";"')).toEqual(table);
    expect(parseCsv('a;b\n1;2', "HEADER='TRUE' delimiter=';'")).toEqual(table);
    expect(parseCsv('a|b\n1|2', 'header=true delimiter=|')).toEqual(table);
    expect(parseCsv('a,b\n1,2', 'header="false" delimiter=""')).toEqual({ header: null, rows: [['a', 'b'], ['1', '2']] });
  });

  it('trims cells and leaves out empty rows', () => {
    expect(parseCsv('\n a ,"b, c" \n,\n\nd,\n', '')).toEqual({ header: null, rows: [['a', 'b, c'], ['d', '']] });
    expect(parseCsv('', 'header="true"')).toEqual({ header: null, rows: [] });
  });

  it('shows cells as text, never as HTML', () => {
    const element = document.createElement('div');
    showCsv({ text: '<b>name</b>\n<img src=x onerror=alert(1)>', info: 'header=true', display: true }, element);
    expect(element.querySelector('th')?.textContent).toBe('<b>name</b>');
    expect(element.querySelector('td')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(element.querySelector('b, img')).toBeNull();
  });
});
