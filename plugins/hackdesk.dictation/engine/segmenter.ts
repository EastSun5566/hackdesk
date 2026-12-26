import { MICROPHONE_SAMPLE_RATE } from '@hackdesk/plugin/main/proposed';

const FRAME = MICROPHONE_SAMPLE_RATE / 50; // 20 ms
const frames = (ms: number) => ms / 20;

/** How far above the background a frame must be to count as speech. */
const SPEECH_MARGIN_DB = 10;
const MINIMUM_SPEECH_DB = -55;
/** The background estimate falls at once and rises about 3 dB a second, so speech can't drag it up. */
const FLOOR_RISE_DB = 0.06;
const LOWEST_FLOOR_DB = -90;
/** Before the first quiet moment, anything this loud is taken for speech. */
const HIGHEST_FLOOR_DB = -45;

/** A pause this long ends a segment. */
const PAUSE = frames(700);
/** After this much, a shorter pause does as well. */
const LONG = frames(8_000);
const SHORT_PAUSE = frames(240);
/** Without any pause, the segment is cut at its quietest moment of the last seconds. */
const LONGEST = frames(12_000);
const CUT_WINDOW = frames(4_000);
/** Speech shorter than this is a click or a breath. */
const LEAST_SPEECH = frames(120);
/** Kept of the silence before speech, for soft first sounds. */
const LEAD_IN = frames(300);

function decibels(frame: Float32Array) {
  let sum = 0;
  for (const sample of frame) sum += sample * sample;
  return 10 * Math.log10(sum / frame.length + 1e-12);
}

/**
 * Cuts speech into segments where the speaker pauses, for a model that recognizes a stretch of audio at a
 * time. Silence never becomes a segment, because models make up words for it.
 */
export class Segmenter {
  private rest = new Float32Array(0);
  private frames: { samples: Float32Array; level: number }[] = [];
  private floor = HIGHEST_FLOOR_DB;
  private speech = 0;
  private quiet = 0;

  /** Takes the next audio and returns the segments that ended in it. */
  push(samples: Float32Array): Float32Array[] {
    const audio = new Float32Array(this.rest.length + samples.length);
    audio.set(this.rest);
    audio.set(samples, this.rest.length);
    const done: Float32Array[] = [];
    let at = 0;
    for (; at + FRAME <= audio.length; at += FRAME) {
      const segment = this.add(audio.slice(at, at + FRAME));
      if (segment) done.push(segment);
    }
    this.rest = audio.slice(at);
    return done;
  }

  /** Ends the audio and returns the last segment, if there is speech in it. */
  flush(): Float32Array | null {
    // Without cutting: a pause that ends right here must not end a segment that nobody takes.
    if (this.rest.length) this.hear(this.rest);
    this.rest = new Float32Array(0);
    return this.take(this.frames.length);
  }

  private hear(samples: Float32Array) {
    const level = decibels(samples);
    this.floor = Math.max(LOWEST_FLOOR_DB, Math.min(level, this.floor + FLOOR_RISE_DB, HIGHEST_FLOOR_DB));
    this.frames.push({ samples, level });
    if (level > this.floor + SPEECH_MARGIN_DB && level > MINIMUM_SPEECH_DB) {
      this.speech += 1;
      this.quiet = 0;
    } else {
      this.quiet += 1;
    }
  }

  private add(samples: Float32Array): Float32Array | null {
    this.hear(samples);
    if (this.speech === 0) {
      if (this.frames.length > LEAD_IN) this.frames.shift();
      return null;
    }
    const { length } = this.frames;
    if (this.quiet >= (length >= LONG ? SHORT_PAUSE : PAUSE)) return this.take(length);
    return length >= LONGEST ? this.take(this.quietestCut()) : null;
  }

  /** The quietest tenth of a second near the end, in frames from the start. */
  private quietestCut() {
    const size = frames(100);
    let best = Infinity;
    let cut = this.frames.length;
    for (let start = this.frames.length - CUT_WINDOW; start + size <= this.frames.length; start += 1) {
      const level = this.frames.slice(start, start + size).reduce((sum, frame) => sum + 10 ** (frame.level / 10), 0);
      if (level <= best) {
        best = level;
        cut = start + size / 2;
      }
    }
    return Math.round(cut);
  }

  private take(count: number): Float32Array | null {
    const taken = this.frames.splice(0, count);
    const enough = this.speech >= LEAST_SPEECH;
    // What is left after a cut in the middle of speech is speech as well.
    this.speech = this.frames.length;
    this.quiet = 0;
    if (!enough) return null;
    const segment = new Float32Array(taken.reduce((sum, frame) => sum + frame.samples.length, 0));
    let at = 0;
    for (const { samples } of taken) {
      segment.set(samples, at);
      at += samples.length;
    }
    return segment;
  }
}
