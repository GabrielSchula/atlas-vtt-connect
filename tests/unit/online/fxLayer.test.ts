import { describe, expect, it } from 'vitest';
import { createFxLayer } from '../../../src/app/online/view/layers/fxLayer';
import type { FxEffect } from '../../../src/app/online/protocol';

/** Just enough of a <video>: every copy plays and pauses on its own. */
class FakeVideo {
  paused = true;
  ended = false;
  readyState = 4;
  duration = 1;
  currentTime = 0;
  loop = false;
  muted = false;
  playsInline = false;
  preload = '';
  src = 'blob:x';
  plays = 0;
  copies: FakeVideo[] = [];
  play(): Promise<void> { this.paused = false; this.plays += 1; return Promise.resolve(); }
  pause(): void { this.paused = true; }
  removeAttribute(): void { this.src = ''; }
  load(): void { /* nothing to load */ }
  cloneNode(): FakeVideo { const copy = new FakeVideo(); this.copies.push(copy); return copy; }
}

const effect = (id: string, loop = false): FxEffect => ({ id, video: 'file', cx: 0, cy: 0, w: 10, h: 10, rot: 0, loop, age: 0 });

describe('Combat+ effects on the players\' map', () => {
  it('plays each effect on its own copy of the video, plays a still one again, and lets a stuck one go', () => {
    let clock = 0;
    const source = new FakeVideo();
    const layer = createFxLayer(() => clock, () => undefined);
    const drawn: unknown[] = [];
    const surface = { push: () => undefined, pop: () => undefined, image: (video: unknown) => { drawn.push(video); } };
    const frame = { scene: { sceneId: 's' }, images: () => ({ image: source, width: 10, height: 10, release: () => undefined }) };
    const draw = (): void => layer.draw(surface as never, frame as never);
    layer.setState('s', [effect('a'), effect('b')]);
    draw();
    expect(source.copies).toHaveLength(2);
    const [a, b] = source.copies as [FakeVideo, FakeVideo];
    // The first effect ends and leaves: the second's own copy keeps playing.
    layer.setState('s', [effect('b')]);
    expect(a.paused).toBe(true);
    expect(a.src).toBe('');
    expect(b.paused).toBe(false);
    // The browser pauses the second's copy: it is asked to play again.
    b.paused = true;
    clock = 1500;
    draw();
    expect(b.plays).toBe(2);
    // Still standing long past its length: given up, and the layer stops asking for frames.
    b.paused = true;
    clock = 6000;
    draw();
    expect(layer.animating?.()).toBe(false);
  });
});
