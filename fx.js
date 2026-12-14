// Hangok (a böngészőben generálva, fájl nélkül) és animációk.
(function (root) {
  'use strict';
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
  let ctx = null, on = true;
  try { on = localStorage.getItem('sp-sound') !== 'off'; } catch (e) {}
  // A böngészők csak érintés vagy billentyű után engednek hangot.
  function unlock() {
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return;
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume();
  }
  addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
  // [frekvencia, kezdés mp, hossz mp]
  function tones(list, type, vol) {
    if (!on || !ctx || ctx.state !== 'running') return;
    for (const [f, at, len] of list) {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
      o.type = type || 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.12, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + len + 0.02);
    }
  }
  const SOUNDS = {
    ok: () => tones([[660, 0, .09], [880, .06, .12]]),
    bad: () => { tones([[160, 0, .16], [120, .1, .2]], 'square', .07); if (on && navigator.vibrate) navigator.vibrate(80); },
    note: () => tones([[1200, 0, .03]], 'triangle', .05),
    unit: () => tones([[523, .12, .12], [659, .19, .12], [784, .26, .2]]),
    count: () => tones([[520, 0, .12]], 'triangle'),
    go: () => tones([[1040, 0, .3]], 'triangle'),
    join: () => tones([[740, 0, .1], [990, .08, .12]], 'sine', .07),
    win: () => tones([[523, 0, .14], [659, .12, .14], [784, .24, .14], [1047, .36, .45]], 'triangle'),
    out: () => tones([[392, 0, .2], [311, .18, .2], [233, .36, .4]], 'triangle'),
    end: () => tones([[784, 0, .18], [587, .16, .35]])
  };
  function anim(el, frames, opts) {
    if (!el || !el.animate || calm()) return;
    el.animate(frames, Object.assign({ duration: 220, easing: EASE, fill: 'backwards' }, opts));
  }
  function confetti() {
    if (calm()) return;
    for (let i = 0; i < 36; i++) {
      const s = document.createElement('i'); s.className = 'confetti';
      s.style.left = Math.random() * 100 + 'vw';
      if (i % 3 === 0) s.style.background = 'var(--ink)';
      document.body.appendChild(s);
      s.animate([{ transform: 'translateY(0) rotate(0)', opacity: 1 },
        { transform: `translate(${Math.random() * 80 - 40}px, 90vh) rotate(${Math.random() * 540}deg)`, opacity: 0 }],
        { duration: 1100 + Math.random() * 900, delay: Math.random() * 250, easing: 'cubic-bezier(0.3,0.1,0.7,1)', fill: 'both' })
        .onfinish = () => s.remove();
    }
  }
  root.FX = {
    anim, confetti,
    play: name => SOUNDS[name] && SOUNDS[name](),
    get on() { return on; },
    toggle() { on = !on; try { localStorage.setItem('sp-sound', on ? 'on' : 'off'); } catch (e) {} if (on) { unlock(); SOUNDS.ok(); } return on; }
  };
})(this);
