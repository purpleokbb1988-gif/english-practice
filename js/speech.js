// 发音（文字转语音）和语音识别，兼容 iPhone Safari
window.Speech = (function () {
  const synth = window.speechSynthesis;
  let voices = [];
  let unlocked = false;

  function loadVoices() {
    if (!synth) return;
    const all = synth.getVoices();
    // 优先加拿大、美国英语
    voices = all.filter(v => /^en[-_](CA|US)/i.test(v.lang));
    if (!voices.length) voices = all.filter(v => /^en/i.test(v.lang));
  }
  if (synth) {
    loadVoices();
    synth.onvoiceschanged = loadVoices;
  }

  // 一些质量较好的声音名字（iPhone / Mac / Chrome）
  const PREFERRED_A = ['Samantha', 'Ava', 'Allison', 'Susan', 'Zoe', 'Google US English', 'Microsoft Aria', 'Microsoft Jenny'];
  const PREFERRED_B = ['Alex', 'Tom', 'Evan', 'Nathan', 'Aaron', 'Fred', 'Microsoft Guy', 'Google UK English Male'];

  function findVoice(name, preferred, exclude) {
    if (!voices.length) loadVoices();
    if (name) {
      const v = voices.find(v => v.name === name);
      if (v) return v;
    }
    for (const p of preferred) {
      const v = voices.find(v => v.name.startsWith(p) && v !== exclude);
      if (v) return v;
    }
    return voices.find(v => v !== exclude) || voices[0] || null;
  }

  function voiceFor(speaker, settings) {
    const a = findVoice(settings.voiceA, PREFERRED_A);
    if (speaker === 'B') return findVoice(settings.voiceB, PREFERRED_B, a) || a;
    return a;
  }

  // iPhone 需要在用户点击时先“解锁”发音
  function unlock() {
    if (!unlocked && player) {
      try { player.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='; const p = player.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    }
    if (unlocked || !synth) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    synth.speak(u);
    unlocked = true;
  }

  function cleanText(text) {
    return text.replace(/\.\.\./g, ',').replace(/…/g, ',');
  }

  // ───────── 预先生成的高音质音频 ─────────
  const player = typeof Audio !== 'undefined' ? new Audio() : null;
  let playToken = 0;
  function audioFile(text, speaker) {
    const idx = window.AUDIO_INDEX;
    if (!idx) return null;
    const role = speaker === 'A' ? 'A' : 'B';
    return idx[role + '|' + text] || idx[(role === 'A' ? 'B' : 'A') + '|' + text] || idx['W|' + text.toLowerCase()] || null;
  }
  function playFile(file, opts) {
    return new Promise(resolve => {
      const my = ++playToken;
      const settings = opts.settings || {};
      const base = (settings.rate || 0.95) / 0.95;
      let done = false;
      const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
      player.onended = finish;
      player.onerror = () => { done = true; clearTimeout(timer); resolve('error'); };
      player.src = 'audio/' + file;
      player.preservesPitch = true;
      player.playbackRate = Math.max(0.5, opts.slow ? base * 0.72 : base);
      const timer = setTimeout(finish, 20000);
      const p = player.play();
      if (p && p.catch) p.catch(() => { if (my === playToken) { done = true; clearTimeout(timer); resolve('error'); } });
    });
  }

  // 读一句。返回 Promise，读完时 resolve
  async function say(text, opts = {}) {
    const file = player && audioFile(text, opts.speaker);
    if (file) {
      if (synth) synth.cancel();
      const r = await playFile(file, opts);
      if (r !== 'error') return;
    }
    return sayTTS(text, opts);
  }
  function sayTTS(text, opts = {}) {
    return new Promise(resolve => {
      if (!synth) return resolve();
      const settings = opts.settings || {};
      const u = new SpeechSynthesisUtterance(cleanText(text));
      const v = voiceFor(opts.speaker || 'A', settings);
      if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = 'en-US'; }
      const base = settings.rate || 0.95;
      u.rate = opts.slow ? Math.max(0.5, base * 0.7) : base;
      if (opts.speaker === 'B' && !settings.voiceB) u.pitch = 0.9;
      let done = false;
      const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
      u.onend = finish;
      u.onerror = finish;
      // iPhone 有时不触发 onend，按长度估算一个保底时间
      const est = (text.split(/\s+/).length / (2.6 * u.rate)) * 1000 + 1500;
      const timer = setTimeout(finish, est);
      synth.speak(u);
    });
  }

  function stop() { if (synth) synth.cancel(); if (player) { playToken++; try { player.pause(); } catch (e) {} } }

  // 依次读一段对话
  async function sayLines(lines, opts = {}) {
    stop();
    const token = (sayLines.token = (sayLines.token || 0) + 1);
    for (let i = 0; i < lines.length; i++) {
      if (token !== sayLines.token) return false;
      opts.onLine && opts.onLine(i);
      await say(lines[i].en, { ...opts, speaker: lines[i].s });
      await new Promise(r => setTimeout(r, opts.slow ? 600 : 350));
    }
    opts.onLine && opts.onLine(-1);
    return true;
  }
  function stopLines() { sayLines.token = (sayLines.token || 0) + 1; stop(); }

  // ───────── 语音识别 ─────────
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canListen = !!Rec;
  let current = null;

  // 听用户讲一句。返回 Promise<string>（识别到的文字，可能为空）
  function listen(opts = {}) {
    return new Promise(resolve => {
      if (!Rec) return resolve(null);
      stop();
      try { current && current.abort(); } catch (e) {}
      const r = new Rec();
      current = r;
      r.lang = 'en-US';
      r.interimResults = true;
      r.continuous = false;
      r.maxAlternatives = 3;
      let finalText = '';
      let interim = '';
      let settled = false;
      const end = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve((finalText || interim).trim());
      };
      r.onresult = e => {
        interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) finalText += res[0].transcript + ' ';
          else interim += res[0].transcript;
        }
        opts.onInterim && opts.onInterim((finalText + interim).trim());
      };
      r.onerror = e => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          opts.onDenied && opts.onDenied();
        }
        end();
      };
      r.onend = end;
      const timer = setTimeout(() => { try { r.stop(); } catch (e) {} }, opts.maxMs || 9000);
      try { r.start(); } catch (e) { end(); }
    });
  }
  function stopListening() { try { current && current.stop(); } catch (e) {} }

  // ───────── 比较相似度 ─────────
  const NUM = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', twenty: '20', thirty: '30', forty: '40', fifty: '50' };
  function words(s) {
    return s.toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/\b(i'm)\b/g, 'i am').replace(/\b(we're)\b/g, 'we are').replace(/\b(it's)\b/g, 'it is')
      .replace(/\b(that's)\b/g, 'that is').replace(/\b(don't)\b/g, 'do not').replace(/\b(didn't)\b/g, 'did not')
      .replace(/\b(isn't)\b/g, 'is not').replace(/\b(i'll)\b/g, 'i will').replace(/\b(i'd)\b/g, 'i would')
      .replace(/\b(we'll)\b/g, 'we will').replace(/\b(what's)\b/g, 'what is').replace(/\b(where's)\b/g, 'where is')
      .replace(/\b(there's)\b/g, 'there is').replace(/\b(they're)\b/g, 'they are').replace(/\b(he's)\b/g, 'he is').replace(/\b(she's)\b/g, 'she is')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/).filter(Boolean)
      .map(w => NUM[w] || w);
  }
  // 返回 0~1：目标句子里有多少比例的词被说出来了
  function similarity(said, target) {
    if (!said) return 0;
    const s = words(said);
    const t = words(target);
    if (!t.length) return 0;
    const pool = s.slice();
    let hit = 0;
    for (const w of t) {
      const i = pool.indexOf(w);
      if (i >= 0) { hit++; pool.splice(i, 1); }
    }
    return hit / t.length;
  }
  function bestMatch(said, targets) {
    let best = 0, idx = 0;
    targets.forEach((t, i) => { const sc = similarity(said, t); if (sc > best) { best = sc; idx = i; } });
    return { score: best, index: idx };
  }

  return { say, stop, sayLines, stopLines, unlock, listen, stopListening, canListen, similarity, bestMatch, getVoices: () => { loadVoices(); return voices; } };
})();
