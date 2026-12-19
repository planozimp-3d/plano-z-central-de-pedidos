export function supportSound() {
  const storageKey = 'plano-z-som-suporte';
  let enabled = false,
    context,
    pending = false;
  try {
    enabled = localStorage.getItem(storageKey) === 'ligado';
  } catch {
    /* preferência só nesta aba */
  }

  function play() {
    if (context?.state !== 'running') return false;
    const now = context.currentTime;
    for (const [index, frequency] of [660, 880].entries()) {
      const start = now + index * 0.12;
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.type = 'sine';
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.001, start);
      volume.gain.exponentialRampToValueAtTime(0.085, start + 0.025);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
      tone.connect(volume).connect(context.destination);
      tone.start(start);
      tone.stop(start + 0.19);
    }
    return true;
  }

  async function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return false;
    try {
      context ??= new Audio();
      if (context.state !== 'running') await context.resume();
      return context.state === 'running';
    } catch {
      return false;
    }
  }

  // Em uma aba recarregada, o primeiro gesto libera o som de avisos novos.
  const resumePending = async () => {
    if (!enabled || context?.state === 'running') return;
    if ((await unlock()) && enabled && pending) {
      pending = false;
      play();
    }
  };
  document.addEventListener('pointerdown', resumePending, true);
  document.addEventListener('keydown', resumePending, true);
  return {
    supported: Boolean(window.AudioContext || window.webkitAudioContext),
    get enabled() {
      return enabled;
    },
    notify() {
      if (!enabled) return false;
      if (play()) return true;
      pending = true;
      return false;
    },
    clear() {
      pending = false;
    },
    async setEnabled(value) {
      if (value && !(await unlock())) return false;
      enabled = value;
      pending = false;
      try {
        localStorage.setItem(storageKey, value ? 'ligado' : 'desligado');
      } catch {
        /* preferência só nesta aba */
      }
      if (value) play();
      return true;
    },
    async test() {
      return (await unlock()) && play();
    },
  };
}
