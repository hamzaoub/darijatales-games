// The ONLY place that talks to the host (YouTube Playables SDK `ytgame`, or local stubs).
// Game code never saves, reads audio state, pauses or shows ads any other way.
// The ytgame calls below follow the SDK reference; verify each against the live SDK before submission.
(() => {
  'use strict';
  const yt = window.ytgame || null;
  const DEV_KEY = 'lantern-siege-dev-save';
  const subs = { audio: [], pause: [], resume: [] };
  let devAudio = true;

  const Platform = {
    hosted: !!yt,

    firstFrameReady() { if (yt) yt.game.firstFrameReady(); },
    gameReady() { if (yt) yt.game.gameReady(); },

    async load() {
      try {
        const raw = yt ? await yt.game.loadData() : localStorage.getItem(DEV_KEY);
        return raw ? JSON.parse(raw) : {};
      } catch (e) { return {}; }
    },
    save(obj) {
      const raw = JSON.stringify(obj);
      try {
        if (yt) return yt.game.saveData(raw);
        localStorage.setItem(DEV_KEY, raw);          // dev stub only; never used when hosted
      } catch (e) { /* a failed save must not break the run */ }
    },

    audioEnabled() { return yt ? yt.system.isAudioEnabled() : devAudio; },
    onAudio(cb) { subs.audio.push(cb); if (yt) yt.system.onAudioEnabledChange(cb); },
    onPause(cb) { subs.pause.push(cb); if (yt) yt.system.onPause(cb); },
    onResume(cb) { subs.resume.push(cb); if (yt) yt.system.onResume(cb); },

    interstitial() { if (yt && yt.ads) { try { yt.ads.requestInterstitialAd(); } catch (e) {} } },
    async rewarded(id) {
      if (yt && yt.ads) { try { return !!(await yt.ads.requestRewardedAd(id)); } catch (e) { return false; } }
      return new Promise(r => setTimeout(() => r(true), 250));   // dev stub: always rewards
    },
    score(n) { if (yt && yt.engagement) { try { yt.engagement.sendScore({ value: n }); } catch (e) {} } },

    // Dev helpers (tests and local play only).
    _dev: {
      pause() { subs.pause.forEach(f => f()); },
      resume() { subs.resume.forEach(f => f()); },
      audio(on) { devAudio = on; subs.audio.forEach(f => f(on)); },
      clear() { localStorage.removeItem(DEV_KEY); },
    },
  };
  window.Platform = Platform;
})();
