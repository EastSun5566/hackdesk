import { describe, expect, it } from 'vitest';

import { serializeTable, splitRowCells, type TableModel } from './hackmd-tables';

describe('HackMD table widget model helpers', () => {
  it('keeps empty cells and escaped pipes when splitting rows', () => {
    expect(splitRowCells('| A |  | escaped \\| pipe |')).toEqual([
      'A',
      '',
      'escaped \\| pipe',
    ]);
  });

  it('serializes uneven rows without dropping columns', () => {
    const model: TableModel = {
      header: ['Name', 'Value', 'Notes'],
      rows: [
        ['Alpha', '1'],
        ['Beta', '2', 'has | pipe'],
      ],
    };

    expect(serializeTable(model)).toBe([
      '| Name | Value | Notes |',
      '| --- | --- | --- |',
      '| Alpha | 1 |  |',
      '| Beta | 2 | has \\| pipe |',
    ].join('\n'));
  });

  it('keeps the delimiter cells as written', () => {
    expect(serializeTable({
      header: ['Left', 'Center', 'Right', 'Plain'],
      delimiter: [':---', ':---:', '---:', ''],
      rows: [['a', 'b', 'c', 'd']],
    })).toBe([
      '| Left | Center | Right | Plain |',
      '| :--- | :---: | ---: | --- |',
      '| a | b | c | d |',
    ].join('\n'));
  });

  it('keeps body cells beyond the header width', () => {
    expect(serializeTable({
      header: ['A', 'B'],
      rows: [['1', '2', '3', 'surplus has | pipe']],
    })).toBe([
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 | 3 | surplus has \\| pipe |',
    ].join('\n'));
  });
});
