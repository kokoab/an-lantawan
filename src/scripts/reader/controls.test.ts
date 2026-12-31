import { afterEach, expect, it, vi } from 'vitest';
import turnSound from '../../assets/audio/paper-turn.mp3?url';
import { setupControls } from './controls';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture(preview = false, withMusic = false, firstStatus = 200) {
  vi.useFakeTimers();
  const button = () =>
    Object.assign(new EventTarget(), { setAttribute: vi.fn(), querySelector: () => ({}) });
  const toggle = Object.assign(button(), { hidden: false });
  const music = button();
  const audio = Object.assign(new EventTarget(), {
    paused: true,
    play: vi.fn(async () => {
      audio.paused = false;
    }),
    pause: vi.fn(() => {
      audio.paused = true;
    }),
  });
  const controls: Record<string, unknown> = {
    '[data-notice]': {},
    '[data-fullscreen]': button(),
    '[data-sound]': toggle,
    '[data-music]': withMusic ? music : null,
    audio: withMusic ? audio : null,
  };
  const root = {
    querySelector: (selector: string) => controls[selector],
    classList: { contains: (name: string) => preview && name === 'preview' },
  };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout }));
  vi.stubGlobal('document', new EventTarget());
  const buffer = { duration: 0.3 };
  const decode = vi.fn(async () => buffer);
  const response = (status: number) => ({
    status,
    ok: status === 200,
    arrayBuffer: async () => new ArrayBuffer(8),
  });
  const fetch = vi
    .fn(async () => response(200))
    .mockImplementationOnce(async () => {
      if (firstStatus === 0) throw new TypeError('offline');
      return response(firstStatus);
    });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = decode;
    },
  );
  const source = () => ({ connect: vi.fn(), start: vi.fn(), stop: vi.fn(), buffer: null });
  const gain = () => ({
    connect: vi.fn(),
    gain: {
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    },
  });
  const ctx = {
    currentTime: 0,
    state: 'running',
    createBufferSource: vi.fn(source),
    createGain: vi.fn(gain),
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    close: vi.fn(async () => {}),
  };
  const opened = vi.fn();
  function Context() {
    opened();
    return ctx;
  }
  vi.stubGlobal('AudioContext', Context);
  const turn = setupControls(root as unknown as HTMLElement);
  return { root, toggle, music, audio, ctx, fetch, decode, buffer, turn, opened };
}

it('preloads once and retriggers immediately for every turn with short, low-gain crossfades', async () => {
  const { turn, ctx, fetch, decode, buffer } = fixture();
  await vi.advanceTimersByTimeAsync(0);
  expect(fetch).toHaveBeenCalledWith(turnSound);
  expect(decode).toHaveBeenCalledOnce();
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  for (const time of [0, 0.12, 0.24, 0.36]) {
    ctx.currentTime = time;
    turn();
    const voice = ctx.createBufferSource.mock.results.at(-1)?.value;
    expect(voice.buffer).toBe(buffer);
    expect(voice.start).toHaveBeenCalledWith(time);
    const gain = ctx.createGain.mock.results.at(-1)?.value.gain;
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0, time);
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.2, time + 0.004);
    const prior = ctx.createBufferSource.mock.results.at(-2)?.value;
    if (prior) {
      expect(ctx.createGain.mock.results.at(-2)?.value.gain.setValueAtTime).toHaveBeenCalledWith(
        0.2,
        time,
      );
      expect(prior.stop).toHaveBeenCalledWith(time + 0.004);
      expect(
        ctx.createGain.mock.results.at(-2)?.value.gain.linearRampToValueAtTime,
      ).toHaveBeenCalledWith(0, time + 0.004);
    }
  }
  expect(ctx.createBufferSource).toHaveBeenCalledTimes(4);
  expect(fetch).toHaveBeenCalledOnce();
});

it('mutes a playing turn without interrupting music and stops both on pagehide', async () => {
  const { turn, toggle, music, audio, ctx } = fixture(false, true);
  await vi.advanceTimersByTimeAsync(0);
  music.dispatchEvent(new Event('click'));
  turn();
  toggle.dispatchEvent(new Event('click'));
  expect(toggle.setAttribute).toHaveBeenCalledWith('aria-pressed', 'false');
  expect(audio.paused).toBe(false);
  expect(ctx.createBufferSource.mock.results[0].value.stop).toHaveBeenCalledOnce();
  turn();
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
  toggle.dispatchEvent(new Event('click'));
  expect(toggle.setAttribute).toHaveBeenCalledWith('aria-pressed', 'true');
  turn();
  window.dispatchEvent(new Event('pagehide'));
  expect(audio.paused).toBe(true);
  expect(ctx.createBufferSource.mock.results[1].value.stop).toHaveBeenCalledOnce();
  expect(ctx.close).toHaveBeenCalledOnce();
});

it('keeps the embedded admin preview silent until its toggle is visible in full screen', async () => {
  const { root, turn, ctx } = fixture(true);
  turn();
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  Object.assign(document, { fullscreenElement: root });
  document.dispatchEvent(new Event('fullscreenchange'));
  await vi.advanceTimersByTimeAsync(0);
  turn();
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
  Object.assign(document, { fullscreenElement: null });
  document.dispatchEvent(new Event('fullscreenchange'));
  expect(ctx.createBufferSource.mock.results[0].value.stop).toHaveBeenCalledOnce();
  turn();
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
});

it('resumes during the gesture and never replays blocked or stale turns', async () => {
  const { ctx, turn } = fixture();
  await vi.advanceTimersByTimeAsync(0);
  ctx.state = 'suspended';
  const blocked = Promise.withResolvers<void>();
  ctx.resume.mockReturnValueOnce(blocked.promise);
  turn();
  expect(ctx.resume).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(500);
  ctx.state = 'running';
  blocked.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  ctx.state = 'suspended';
  ctx.resume.mockRejectedValueOnce(new Error('blocked'));
  turn();
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  turn();
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
});

it('retries a failed sample on the next gesture and ignores a decode completed after mute', async () => {
  const { turn, ctx, fetch, decode, toggle } = fixture();
  decode.mockRejectedValueOnce(new Error('corrupt response'));
  await vi.advanceTimersByTimeAsync(0);
  const pending = Promise.withResolvers<{ duration: number }>();
  decode.mockReturnValueOnce(pending.promise);
  turn();
  await vi.advanceTimersByTimeAsync(0);
  expect(fetch).toHaveBeenCalledTimes(2);
  toggle.dispatchEvent(new Event('click'));
  pending.resolve({ duration: 0.3 });
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  toggle.dispatchEvent(new Event('click'));
  turn();
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
});

it('cancels a pending unlock on hide and plays the next gesture without replaying the old one', async () => {
  const { turn, ctx } = fixture();
  await vi.advanceTimersByTimeAsync(0);
  const pending = Promise.withResolvers<void>();
  ctx.state = 'suspended';
  ctx.resume.mockReturnValueOnce(pending.promise);
  turn();
  Object.assign(document, { hidden: true });
  document.dispatchEvent(new Event('visibilitychange'));
  ctx.state = 'running';
  Object.assign(document, { hidden: false });
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  turn();
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
});

it('opens the device before the first turn without resuming or playing on load', async () => {
  const { ctx, opened, turn } = fixture();
  let elapsed = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  opened.mockImplementation(() => {
    elapsed += 222;
  });
  ctx.state = 'suspended';
  await vi.advanceTimersByTimeAsync(0);
  expect(opened).toHaveBeenCalledOnce();
  expect(ctx.resume).not.toHaveBeenCalled();
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  const pressed = performance.now();
  turn();
  expect(performance.now() - pressed).toBe(0);
  expect(ctx.resume).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
  expect(opened).toHaveBeenCalledOnce();
});

it.each([100, 150, 250])(
  'plays the first trusted turn once after a %i ms output unlock',
  async (ms) => {
    const { ctx, turn } = fixture();
    await vi.advanceTimersByTimeAsync(0);
    ctx.state = 'suspended';
    const unlock = Promise.withResolvers<void>();
    ctx.resume.mockReturnValueOnce(unlock.promise);
    turn();
    await vi.advanceTimersByTimeAsync(ms);
    ctx.state = 'running';
    unlock.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.createBufferSource).toHaveBeenCalledOnce();
    expect(ctx.createBufferSource.mock.results[0].value.start).toHaveBeenCalledOnce();
  },
);

it('keeps only the latest turn during unlock and discards late network responses', async () => {
  const { ctx, turn, decode } = fixture();
  const slow = Promise.withResolvers<{ duration: number }>();
  decode.mockReturnValueOnce(slow.promise);
  await vi.advanceTimersByTimeAsync(0);
  turn();
  await vi.advanceTimersByTimeAsync(150);
  slow.resolve({ duration: 0.3 });
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  const unlock = Promise.withResolvers<void>();
  ctx.state = 'suspended';
  ctx.resume.mockReturnValue(unlock.promise);
  turn();
  await vi.advanceTimersByTimeAsync(100);
  turn();
  await vi.advanceTimersByTimeAsync(100);
  ctx.state = 'running';
  unlock.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
});

it.each([404, 410])(
  'hides missing sound after HTTP %i and never refetches across 25 turns',
  async (status) => {
    const { turn, fetch, toggle, ctx, decode, music, audio } = fixture(false, true, status);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 25; i++) await turn();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fetch).toHaveBeenCalledOnce();
    expect(toggle.hidden).toBe(true);
    expect(decode).not.toHaveBeenCalled();
    expect(ctx.createBufferSource).not.toHaveBeenCalled();
    music.dispatchEvent(new Event('click'));
    expect(audio.paused).toBe(false);
  },
);

it.each([0, 503])('retries temporary sound failure %i on the next turn', async (status) => {
  const { turn, fetch, toggle, ctx } = fixture(false, false, status);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle.hidden).toBe(false);
  await turn();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
});
