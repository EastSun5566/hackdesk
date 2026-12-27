import { describe, expect, it } from 'vitest';

import { continueTranscript, writeInScript } from './transcript';

describe('writeInScript', () => {
  it.each([
    ['zh-TW', '我们的人口结构急速老化。', '我們的人口結構急速老化。'],
    ['zh-TW', '台湾的网络软件', '台灣的網路軟體'],
    ['zh-HK', '这里的网络', '這裏的網絡'],
    ['yue', '你们去哪里', '你們去哪裏'],
    ['zh-CN', '開源軟體說明', '开源软体说明'],
  ])('writes %s in its own characters', (locale, heard, expected) => {
    expect(writeInScript(heard, locale)).toBe(expected);
  });

  it.each([
    ['zh-TW', '則正確地說明了星球的大小。'],
    ['zh-CN', '这样就说明了问题。'],
    ['zh-TW', 'Deploy it with Docker.'],
    ['zh-TW', '国の経済について'],
    ['ja', '国の経済'],
    ['en', '我们'],
  ])('leaves %s text that is right as it is: %s', (locale, heard) => {
    expect(writeInScript(heard, locale)).toBe(heard);
  });
});

describe('continueTranscript', () => {
  it.each([
    ['', ' Hello. ', 'Hello.'],
    ['Hello.', 'World.', ' World.'],
    ['你好。', '世界', '世界'],
    ['用 Docker', '部署', '部署'],
    ['你好。', 'Hello', 'Hello'],
    ['안녕하세요.', '반갑습니다.', ' 반갑습니다.'],
    ['Hello.', '  ', ''],
  ])('adds to %j the segment %j as %j', (before, segment, added) => {
    expect(continueTranscript(before, segment)).toBe(added);
  });
});
