import turnSound from '../../assets/audio/paper-turn.mp3?url';
import { required } from './dom';

const turnGain = 0.2;

// Decode in parallel with output setup, without requiring autoplay permission.
async function loadRustle() {
  const response = await fetch(turnSound);
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new Error('Page sound unavailable');
  const bytes = await response.arrayBuffer();
  return new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes);
}

function startRustle(context: AudioContext, buffer: AudioBuffer) {
  const source = context.createBufferSource();
  const volume = context.createGain();
  const gain = volume.gain;
  const start = context.currentTime;
  const fade = 0.004;
  source.buffer = buffer;
  source.connect(volume);
  volume.connect(context.destination);
  gain.setValueAtTime(0, start);
  gain.linearRampToValueAtTime(turnGain, start + fade);
  source.start(start);
  return () => {
    const now = context.currentTime;
    if (now >= start + buffer.duration) return;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(turnGain * Math.min(1, (now - start) / fade), now);
    gain.linearRampToValueAtTime(0, now + fade);
    source.stop(now + fade);
  };
}

function pageSound(root: HTMLElement) {
  const toggle = required<HTMLButtonElement>(root, '[data-sound]');
  const preview = root.classList.contains('preview');
  let enabled = true;
  let context: AudioContext | undefined;
  let buffer: AudioBuffer | null | undefined;
  let loading: Promise<void> | undefined;
  let decodedAt = 0;
  let fadeOut: (() => void) | undefined;
  let revision = 0;
  const prepare = () => {
    if (buffer !== undefined) return;
    loading ??= loadRustle().then(
      (sample) => {
        buffer = sample;
        if (sample === null) {
          // A missing optional track stays unavailable until the reader reloads.
          toggle.hidden = true;
          void context?.close().catch(() => {});
          context = undefined;
          return;
        }
        decodedAt = performance.now();
      },
      () => {
        loading = undefined;
      },
    );
    return loading;
  };
  const audible = () =>
    enabled &&
    buffer !== null &&
    !document.hidden &&
    (!preview || document.fullscreenElement === root);
  let warmTimer = 0;
  const warm = () => {
    if (!audible()) return;
    void prepare();
    if (context) return;
    // Opening the device can block for hundreds of milliseconds. Do that in
    // a separate task during reader startup, never in the first curl's handler.
    clearTimeout(warmTimer);
    warmTimer = window.setTimeout(() => {
      if (!audible()) return;
      try {
        context ??= new AudioContext({ latencyHint: 'interactive' });
      } catch {
        // Some browsers require a gesture even to construct the context.
      }
    }, 0);
  };
  const stop = () => {
    revision++;
    fadeOut?.();
    fadeOut = undefined;
  };
  toggle.addEventListener('click', () => {
    enabled = !enabled;
    toggle.setAttribute('aria-pressed', String(enabled));
    toggle.title = enabled ? 'Mute page turns' : 'Unmute page turns';
    if (enabled) warm();
    else stop();
  });
  if (preview) {
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement === root) warm();
      else stop();
    });
  } else warm();
  window.addEventListener('pagehide', (e) => {
    clearTimeout(warmTimer);
    stop();
    if (!e.persisted) void context?.close().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else warm();
  });

  return async () => {
    if (!audible()) return;
    stop();
    const current = revision;
    const requested = performance.now();
    try {
      // Resume while user activation is live. Retry a denied warm-up here.
      context ??= new AudioContext({ latencyHint: 'interactive' });
      if (context.state !== 'running') await context.resume();
      if (!buffer) await prepare();
      // Allow device unlock through this rustle, but never replay obsolete
      // input or wait through a slow fetch for a sample that wasn't ready.
      if (
        !buffer ||
        current !== revision ||
        context.state !== 'running' ||
        decodedAt - requested > 80 ||
        performance.now() - requested > 400
      )
        return;
      fadeOut = startRustle(context, buffer);
    } catch {
      // A rejected resume leaves navigation untouched. Retry on the next turn.
    }
  };
}

/** These controls stay mounted across page turns, so playback never restarts. */
export function setupControls(root: HTMLElement) {
  const notice = required<HTMLElement>(root, '[data-notice]');
  let timer = 0;
  const warn = (message: string) => {
    notice.textContent = message;
    notice.hidden = false;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      notice.hidden = true;
    }, 5000);
  };
  const full = required<HTMLButtonElement>(root, '[data-fullscreen]');
  full.hidden = !document.fullscreenEnabled;
  full.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch {
      warn('Full screen is unavailable in this browser.');
    }
  });
  document.addEventListener('fullscreenchange', () => {
    full.title = document.fullscreenElement ? 'Exit full screen' : 'Read full screen';
    full.setAttribute('aria-label', full.title);
  });

  const playTurn = pageSound(root);
  const audio = root.querySelector('audio');
  const music = root.querySelector<HTMLButtonElement>('[data-music]');
  if (!audio || !music) return playTurn;
  const sync = () => {
    music.setAttribute('aria-pressed', String(!audio.paused));
    music.title = audio.paused ? 'Play music' : 'Pause music';
    music.setAttribute('aria-label', music.title);
    required(music, 'span').textContent = audio.paused ? 'Music off' : 'Music on';
  };
  music.addEventListener('click', () => {
    if (!audio.paused) audio.pause();
    else
      audio.play().catch(() => {
        sync();
        warn('The soundtrack couldn’t play. Try again.');
      });
  });
  audio.addEventListener('play', sync);
  audio.addEventListener('pause', sync);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) audio.pause();
  });
  window.addEventListener('pagehide', () => {
    audio.pause();
    audio.currentTime = 0;
  });
  return playTurn;
}
