import { describe, expect, it } from 'vitest';

import { Segmenter } from './segmenter';

const RATE = 16_000;

/** Sound at an amplitude, as seconds of a 200 Hz tone. */
function tone(seconds: number, amplitude = 0.2) {
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, index) => amplitude * Math.sin((index * 2 * Math.PI * 200) / RATE));
}
const silence = (seconds: number) => tone(seconds, 0.0005);

function run(...parts: Float32Array[]) {
  const segmenter = new Segmenter();
  const segments: Float32Array[] = [];
  for (const part of parts) {
    // As it arrives from the microphone, in pieces that don't line up with the segmenter's frames.
    for (let at = 0; at < part.length; at += 1_500) segments.push(...segmenter.push(part.slice(at, at + 1_500)));
  }
  const last = segmenter.flush();
  return [...segments, ...(last ? [last] : [])].map(segment => segment.length / RATE);
}

describe('Segmenter', () => {
  it('cuts where the speaker pauses, with a little silence kept before the speech', () => {
    const segments = run(silence(1), tone(2), silence(1), tone(1), silence(0.1));
    expect(segments).toHaveLength(2);
    expect(segments[0]).toBeGreaterThan(2.5);
    expect(segments[0]).toBeLessThan(3.2);
    expect(segments[1]).toBeGreaterThan(1.1);
    expect(segments[1]).toBeLessThan(1.6);
  });

  it('keeps speech with short breaks in one segment', () => {
    expect(run(silence(0.5), tone(1), silence(0.3), tone(1), silence(0.3), tone(1))).toHaveLength(1);
  });

  it('takes a shorter break once a segment is long', () => {
    expect(run(silence(0.5), tone(9), silence(0.3), tone(1))).toHaveLength(2);
  });

  it('cuts speech without a break at its quietest moment, and loses none of it', () => {
    const segments = run(silence(0.5), tone(10), tone(0.1, 0.02), tone(6));
    expect(segments).toHaveLength(2);
    expect(segments[0]).toBeCloseTo(10.35, 0);
    expect(segments[0]! + segments[1]!).toBeCloseTo(16.4, 1);
  });

  it.each([
    ['silence', [silence(5)]],
    ['steady background noise', [tone(8, 0.004)]],
    ['a click', [silence(1), tone(0.05), silence(2)]],
    ['nothing at all', []],
  ])('makes no segment of %s', (_name, parts) => {
    expect(run(...parts)).toEqual([]);
  });

  it('loses nothing whenever the recording stops after speech', () => {
    // The microphone sends the last sound in pieces of 8 ms.
    for (const [spoken, from] of [[1, 0.6], [9, 0.2]] as const) {
      for (let pause = from; pause < from + 0.2; pause += 0.008) {
        const heard = run(tone(spoken), silence(pause)).reduce((sum, seconds) => sum + seconds, 0);
        expect(heard, `stopped ${pause.toFixed(3)} s after ${spoken} s of speech`).toBeGreaterThanOrEqual(spoken);
      }
    }
  });

  it('hears speech above background noise', () => {
    expect(run(tone(3, 0.004), tone(1), tone(2, 0.004))).toHaveLength(1);
  });

  it('hears speech that starts with the recording', () => {
    expect(run(tone(1), silence(1))).toHaveLength(1);
  });
});
