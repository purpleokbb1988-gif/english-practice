// 开口就好：主程序
(function () {
  'use strict';

  // ───────── 小工具 ─────────
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const toUTC = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);
  const addDays = (s, n) => { const d = new Date(toUTC(s) + n * 86400000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const uniq = a => [...new Set(a)];

  // ───────── 数据保存 ─────────
  const KEY = 'kaikou_v1';
  const DEFAULT = {
    setup: false,
    settings: { city: 'Hong Kong', cityZh: '香港', surname: 'Chan', rate: 0.95, voiceA: '', voiceB: '', noMic: false },
    tripDate: '2027-01-29', tripDays: 15,
    daysDone: 0, dates: {}, xp: 0,
    srs: {}, understood: {}, spoken: 0,
    session: null, journal: [], missions: {},
  };
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (d) return { ...DEFAULT, ...d, settings: { ...DEFAULT.settings, ...(d.settings || {}) } };
    } catch (e) {}
    return JSON.parse(JSON.stringify(DEFAULT));
  }
  let S = load();
  S.tripDays = window.MISSIONS.length; // 旅行天数 = 实战任务数
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));

  // ───────── 内容查找 ─────────
  const SC = {};
  window.SCENARIOS.forEach(s => (SC[s.id] = s));
  const fill = t => String(t == null ? '' : t)
    .replace(/\{city\}/g, S.settings.city).replace(/\{cityZh\}/g, S.settings.cityZh)
    .replace(/\{surname\}/g, S.settings.surname).replace(/\{surnameZh\}/g, S.settings.surname);
  const phrase = id => { const [sid, i] = id.split(':'); return SC[sid] && SC[sid].phrases[+i]; };
  const quickItem = id => { const [sid, i] = id.split(':'); return SC[sid] && SC[sid].quick[+i]; };
  const dialogue = id => { for (const s of window.SCENARIOS) { const d = s.dialogues.find(d => d.id === id); if (d) return d; } return null; };
  const phraseIds = sid => SC[sid].phrases.map((_, i) => `${sid}:${i}`);
  const quickIds = sid => SC[sid].quick.map((_, i) => `${sid}:${i}`);
  const ytLink = q => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q);

  // ───────── 统计 ─────────
  function streak() {
    let d = today(), n = 0;
    if (!(S.dates[d] && S.dates[d].done)) d = addDays(d, -1);
    while (S.dates[d] && S.dates[d].done) { n++; d = addDays(d, -1); }
    return n;
  }
  const doneToday = () => !!(S.dates[today()] && S.dates[today()].done);
  function addXP(n) {
    S.xp += n;
    const t = today();
    S.dates[t] = S.dates[t] || { xp: 0, done: false };
    S.dates[t].xp += n;
    if (S.session) S.session.xp = (S.session.xp || 0) + n;
    save();
    flashXP(n);
  }
  function tripStatus() {
    const d = diffDays(today(), S.tripDate);
    if (d > 0) return { phase: 'before', days: d };
    if (-d < S.tripDays) return { phase: 'during', day: -d + 1 };
    return { phase: 'after' };
  }

  // ───────── 间隔复习（记忆盒子） ─────────
  const INTERVAL = [0, 1, 2, 4, 7, 14];
  function srsAdd(id) { if (!S.srs[id]) S.srs[id] = { box: 1, due: addDays(today(), 1) }; }
  function srsRate(id, ok) {
    const r = S.srs[id] || { box: 1 };
    r.box = ok ? Math.min(5, r.box + 1) : 1;
    r.due = addDays(today(), ok ? INTERVAL[r.box] : 1);
    S.srs[id] = r;
    save();
  }

  // ───────── 生成每日训练 ─────────
  function planFor(dayIndex) {
    if (dayIndex < window.PLAN.length) return window.PLAN[dayIndex];
    return { s: ['review'], t: '自由复习：保持手感' };
  }
  function learnedScenarios(dayIndex) {
    const ids = [];
    window.PLAN.slice(0, Math.max(1, dayIndex)).forEach(p => p.s.forEach(s => s !== 'review' && ids.push(s)));
    return uniq(ids);
  }
  // 日常口语场景（按顺序轮流）
  const DAILY_ORDER = ['d-keeptalking', 'd-videocall', 'd-neighbor', 'd-teacher', 'd-feelings', 'd-doctor', 'd-parents', 'd-errands', 'd-home'];
  const dailyList = () => {
    const all = window.SCENARIOS.filter(s => s.cat === 'daily').map(s => s.id);
    return DAILY_ORDER.filter(id => all.includes(id)).concat(all.filter(id => !DAILY_ORDER.includes(id)));
  };
  const nextDaily = () => { const l = dailyList(); return l.length ? l[(S.dailyIdx || 0) % l.length] : null; };
  // 旅行结束后（或者旅行计划做完之后）只练日常口语
  const dailyOnly = () => tripStatus().phase === 'after';
  function pickIds(pool, n, isSeen) {
    pool = uniq(pool);
    return pool.filter(id => !isSeen(id)).concat(shuffle(pool.filter(isSeen))).slice(0, n);
  }
  const poolOf = (sids, fn) => { const a = []; sids.forEach(s => a.push(...fn(s))); return a; };
  const dlgIds = sid => SC[sid].dialogues.map(d => d.id);
  const seenP = id => !!S.srs[id], seenD = id => !!S.understood[id], never = () => false;

  function buildSession(opts = {}) {
    const dayIndex = S.daysDone;
    let title, sub = '', tS = [], dS = [];
    if (opts.scenario) {
      (SC[opts.scenario].cat === 'daily' ? dS : tS).push(opts.scenario);
      title = '场景练习：' + SC[opts.scenario].title;
    } else if (dailyOnly() && nextDaily()) {
      dS = [nextDaily()];
      title = '日常口语：' + SC[dS[0]].title;
    } else {
      const p = planFor(dayIndex);
      title = p.t;
      tS = p.s[0] === 'review' ? shuffle(learnedScenarios(dayIndex).filter(s => s !== 'rescue')).slice(0, 3) : p.s.slice();
      if (!tS.length) tS = ['rescue'];
      if (nextDaily()) { dS = [nextDaily()]; sub = '日常：' + SC[dS[0]].title; }
    }
    const isRescueDay = tS.length === 1 && tS[0] === 'rescue';
    const mixed = tS.length && dS.length;
    const tKeys = poolOf(tS.filter(s => s !== 'rescue'), phraseIds);
    const rescueP = phraseIds('rescue');

    // 每关的数量分配：混合练习时大约 2/3 旅行、1/3 日常
    let warm, dlg, quick, rp;
    if (mixed) {
      warm = (isRescueDay ? rescueP.slice(0, 6) : pickIds(rescueP, 2, seenP).concat(pickIds(tKeys, 3, seenP)))
        .concat(pickIds(phraseIds(dS[0]), 3, seenP));
      dlg = pickIds(poolOf(tS, dlgIds), 1, seenD).concat(pickIds(dlgIds(dS[0]), 1, seenD));
      quick = shuffle(poolOf(tS, quickIds)).slice(0, 3).concat(isRescueDay ? [] : shuffle(quickIds('rescue')).slice(0, 1), shuffle(quickIds(dS[0])).slice(0, 2));
      rp = dayIndex % 3 === 2 ? dS[0] : tS[tS.length - 1];
    } else {
      const S1 = tS.length ? tS : dS;
      const keys = poolOf(S1.filter(s => s !== 'rescue'), phraseIds);
      warm = isRescueDay ? rescueP.slice(0, 8) : pickIds(rescueP, 2, seenP).concat(pickIds(keys, 6, seenP));
      dlg = pickIds(poolOf(S1, dlgIds), 2, seenD);
      if (dlg.length < 2) dlg = dlg.concat(pickIds(dlgIds('rescue'), 2 - dlg.length, never));
      quick = shuffle(poolOf(S1, quickIds)).slice(0, 5).concat(isRescueDay ? [] : shuffle(quickIds('rescue')).slice(0, 1));
      rp = S1[S1.length - 1];
    }
    S.session = {
      date: today(), day: dayIndex + 1, title, sub, sids: tS.concat(dS), daily: dS[0] || null,
      warm: uniq(warm), dlg: uniq(dlg), quick: uniq(quick), rp,
      stage: 0, xp: 0, custom: !!opts.scenario, dailyMode: !opts.scenario && !tS.length, finished: false,
    };
    save();
  }

  // ───────── 声音反馈 ─────────
  let actx;
  function ding(good = true) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const notes = good ? [660, 880] : [440];
      notes.forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = f; o.type = 'sine';
        g.gain.setValueAtTime(0.0001, actx.currentTime + i * 0.12);
        g.gain.exponentialRampToValueAtTime(0.25, actx.currentTime + i * 0.12 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + i * 0.12 + 0.25);
        o.connect(g).connect(actx.destination);
        o.start(actx.currentTime + i * 0.12); o.stop(actx.currentTime + i * 0.12 + 0.3);
      });
    } catch (e) {}
  }
  function flashXP(n) {
    const el = document.createElement('div');
    el.className = 'xp-pop';
    el.textContent = `+${n} ⭐`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }
  function confetti() {
    const box = document.createElement('div');
    box.className = 'confetti';
    const em = ['🎉', '⭐', '🍁', '✨', '💪', '🎊'];
    for (let i = 0; i < 28; i++) {
      const s = document.createElement('span');
      s.textContent = em[i % em.length];
      s.style.left = Math.random() * 100 + 'vw';
      s.style.animationDelay = Math.random() * 0.6 + 's';
      s.style.fontSize = 18 + Math.random() * 18 + 'px';
      box.appendChild(s);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 3500);
  }

  // ───────── 发音小工具 ─────────
  const say = (text, o = {}) => Speech.say(fill(text), { settings: S.settings, ...o });
  const playBtns = (text, speaker = 'A') => `
    <button class="btn-icon" data-act="say" data-text="${esc(fill(text))}" data-sp="${speaker}" aria-label="播放">🔊</button>
    <button class="btn-icon" data-act="saySlow" data-text="${esc(fill(text))}" data-sp="${speaker}" aria-label="慢速">🐢</button>`;
  const micAvailable = () => Speech.canListen && !S.settings.noMic;


  // ───────── 点字查意思 ─────────
  // 把英文句子拆成可以点击的单词；kws = 要标黄的关键词
  function wordify(text, kws) {
    text = fill(text);
    let marks = null;
    if (kws && kws.length) {
      marks = new Array(text.length).fill(false);
      const low = text.toLowerCase();
      kws.forEach(k => { const kl = fill(k).toLowerCase(); let i = low.indexOf(kl); while (i >= 0 && kl) { for (let j = i; j < i + kl.length; j++) marks[j] = true; i = low.indexOf(kl, i + kl.length); } });
    }
    const re = /[A-Za-z0-9][A-Za-z0-9'’-]*[A-Za-z0-9]|[A-Za-z0-9]/g;
    let out = '', last = 0, inMark = false, m;
    const put = (str, at, isWord) => {
      const mk = marks ? marks[at] : false;
      if (mk && !inMark) { out += '<mark>'; inMark = true; }
      if (!mk && inMark) { out += '</mark>'; inMark = false; }
      out += isWord && /[A-Za-z]/.test(str) ? `<span class="w" data-act="word" data-arg="${esc(str)}">${esc(str)}</span>` : esc(str);
    };
    while ((m = re.exec(text))) {
      if (m.index > last) put(text.slice(last, m.index), last, false);
      put(m[0], m.index, true);
      last = m.index + m[0].length;
    }
    if (last < text.length) put(text.slice(last), last, false);
    if (inMark) out += '</mark>';
    return out;
  }
  // 查词：先查原词，再试去掉 -s / -ed / -ing 等词尾
  function lookup(word) {
    const G = window.GLOSSARY || {};
    let w = word.toLowerCase().replace(/’/g, "'");
    const tries = [w, w.replace(/'s$/, ''), w.replace(/s'$/, 's')];
    const base = w.replace(/'s$/, '');
    if (/ies$/.test(base)) tries.push(base.slice(0, -3) + 'y');
    if (/es$/.test(base)) tries.push(base.slice(0, -2));
    if (/s$/.test(base)) tries.push(base.slice(0, -1));
    if (/ied$/.test(base)) tries.push(base.slice(0, -3) + 'y');
    if (/ed$/.test(base)) { const b = base.slice(0, -2); tries.push(b, b + 'e', b.slice(0, -1)); }
    if (/ing$/.test(base)) { const b = base.slice(0, -3); tries.push(b, b + 'e', b.slice(0, -1)); }
    if (/ly$/.test(base)) tries.push(base.slice(0, -2));
    if (/er$/.test(base)) tries.push(base.slice(0, -2), base.slice(0, -1));
    if (/est$/.test(base)) tries.push(base.slice(0, -3), base.slice(0, -2));
    for (const t of tries) if (G[t]) return { key: t, zh: G[t] };
    return null;
  }
  function openWord(word) {
    closeWord();
    const hit = lookup(word);
    const key = hit ? hit.key : word.toLowerCase();
    const saved = !!(S.words && S.words[key]);
    const el = document.createElement('div');
    el.className = 'sheet-bg';
    el.dataset.act = 'closeWord';
    el.innerHTML = `
      <div class="sheet" data-act="noop">
        <div class="sheet-word">${esc(word)}${hit && hit.key !== word.toLowerCase() ? `<span class="base">（原形 ${esc(hit.key)}）</span>` : ''}</div>
        <div class="row">
          <button class="btn-icon" data-act="say" data-text="${esc(key)}" data-sp="B">🔊</button>
          <button class="btn-icon" data-act="saySlow" data-text="${esc(key)}" data-sp="B">🐢</button>
        </div>
        <div class="sheet-zh">${hit ? esc(hit.zh) : '这个词暂时没有收录解释。'}</div>
        <div class="row">
          <button class="btn-${saved ? 'secondary' : 'primary'}" data-act="saveWord" data-arg="${esc(key)}">${saved ? '✓ 已在生词本' : '⭐ 加入生词本'}</button>
          <a class="btn-secondary" href="https://dictionary.cambridge.org/dictionary/english-chinese-simplified/${encodeURIComponent(key)}" target="_blank" rel="noopener">查更多 ↗</a>
        </div>
        <button class="btn-link" data-act="closeWord">关闭</button>
      </div>`;
    document.body.appendChild(el);
    Speech.unlock();
    Speech.say(key, { settings: S.settings, speaker: 'B' });
  }
  function closeWord() { document.querySelectorAll('.sheet-bg').forEach(e => e.remove()); }

  // ───────── 界面状态 ─────────
  let view = S.setup ? 'home' : 'onboard';
  let viewArg = null;
  let R = {}; // 当前训练关卡的临时状态

  const STAGES = [
    { icon: '🛟', name: '救命句热身', tip: '跟着读出声。不用怕读错，开口就是进步。' },
    { icon: '👂', name: '听力挑战', tip: '不用每个字都听懂，抓住几个关键词就能猜出意思。' },
    { icon: '⚡', name: '快速反应', tip: '听完马上回答，不要先想中文！说错也没关系，速度比完美更重要。' },
    { icon: '🎭', name: '角色扮演', tip: '想象你真的在加拿大。看提示，用自己的话说出来就可以。' },
    { icon: '🔁', name: '复习打卡', tip: '看中文意思，试着用英语说出来。' },
  ];

  // ───────── 渲染入口 ─────────
  function render() {
    const app = $('#app');
    let html = '';
    switch (view) {
      case 'onboard': html = vOnboard(); break;
      case 'home': html = vHome(); break;
      case 'session': html = vSession(); break;
      case 'library': html = vLibrary(); break;
      case 'scenario': html = vScenario(viewArg); break;
      case 'travel': html = vTravel(); break;
      case 'rescueCard': html = vRescueCard(); break;
      case 'progress': html = vProgress(); break;
      case 'settings': html = vSettings(); break;
      case 'words': html = vWords(); break;
    }
    const showNav = !['onboard', 'session', 'rescueCard'].includes(view);
    app.innerHTML = `<main class="${showNav ? 'with-nav' : ''}">${html}</main>${showNav ? vNav() : ''}`;
    if (view === 'settings') fillVoiceOptions();
  }
  function go(v, arg) { if (v !== 'session') Speech.stopLines(); view = v; viewArg = arg; render(); window.scrollTo(0, 0); }

  function vNav() {
    const tab = (v, icon, label) => `<button class="${view === v || (v === 'library' && view === 'scenario') || (v === 'progress' && ['words', 'settings'].includes(view)) ? 'on' : ''}" data-act="go" data-arg="${v}"><span>${icon}</span>${label}</button>`;
    return `<nav class="tabbar">${tab('home', '🏠', '今日')}${tab('library', '📚', '场景')}${tab('travel', '✈️', '旅行')}${tab('progress', '📈', '进步')}</nav>`;
  }

  // ───────── 首次设置 ─────────
  const CITIES = [['Hong Kong', '香港'], ['Guangzhou', '广州'], ['Shenzhen', '深圳'], ['Macau', '澳门'], ['Foshan', '佛山'], ['China', '中国']];
  function vOnboard() {
    return `
    <div class="onboard">
      <div class="logo">🍁</div>
      <h1>开口就好</h1>
      <p class="lead">每天 30 分钟，出发去加拿大之前，<br>练到听不懂也不慌、能开口回应。</p>
      <div class="card">
        <label>你来自哪里？（和外国人聊天时会用到）</label>
        <select id="ob-city">${CITIES.map(([en, zh]) => `<option value="${en}|${zh}">${zh}（${en}）</option>`).join('')}</select>
        <label>你的姓（拼音，订房订车时用）</label>
        <input id="ob-surname" placeholder="例如 Chan、Wong、Li" value="">
        <label>出发日期</label>
        <input id="ob-trip" type="date" value="${S.tripDate}">
      </div>
      <button class="btn-primary big" data-act="finishOnboard">开始 🚀</button>
      <p class="small muted">请把手机音量调大一点。练习时需要讲出声，第一次按 🎤 时手机会问你是否允许使用麦克风，请选择“允许”。</p>
    </div>`;
  }

  // ───────── 首页 ─────────
  function vHome() {
    const ts = tripStatus();
    const st = streak();
    const sess = S.session && S.session.date === today() ? S.session : null;
    const dayIdx = S.daysDone;
    const p = planFor(dayIdx);
    let tripLine = '';
    if (ts.phase === 'before') tripLine = `距离出发去加拿大还有 <b>${ts.days}</b> 天`;
    else if (ts.phase === 'during') tripLine = `旅行第 <b>${ts.day}</b> 天！今天的实战任务在“旅行”页`;
    else tripLine = '欢迎回来！继续保持练习';

    let main;
    if (sess && !sess.finished) {
      main = `
        <div class="card today">
          <div class="tag">第 ${sess.day} 天 ${sess.custom ? '· 场景练习' : ''}</div>
          <h2>${esc(sess.title)}</h2>
          ${sess.sub ? `<p class="sub-daily">＋ ${esc(sess.sub)}</p>` : ''}
          <p class="muted">已完成 ${sess.stage} / 5 关</p>
          <button class="btn-primary big" data-act="startSession">继续第 ${sess.stage + 1} 关 →</button>
        </div>`;
    } else if (doneToday()) {
      main = `
        <div class="card today done">
          <div class="big-emoji">🎉</div>
          <h2>今天的训练完成了！</h2>
          <p class="muted">明天会解锁：${esc(dailyOnly() && nextDaily() ? '日常口语：' + SC[nextDaily()].title : p.t)}</p>
          <button class="btn-secondary" data-act="newSession">还有时间？提前练下一天</button>
        </div>`;
    } else {
      const nd = nextDaily();
      const dOnly = dailyOnly() && nd;
      const icons = dOnly ? SC[nd].icon : (p.s[0] === 'review' ? '🔁' : p.s.map(s => SC[s].icon).join(' ')) + (nd ? ' ＋ ' + SC[nd].icon : '');
      main = `
        <div class="card today">
          <div class="tag">${dOnly ? `日常口语 · 第 ${(S.dailyIdx || 0) + 1} 课` : `第 ${dayIdx + 1} 天 / 30`}</div>
          <div class="scn-icons">${icons}</div>
          <h2>${esc(dOnly ? SC[nd].title : p.t)}</h2>
          ${!dOnly && nd ? `<p class="sub-daily">＋ 日常：${esc(SC[nd].title)}</p>` : ''}
          <p class="muted">约 30 分钟 · 5 关</p>
          <button class="btn-primary big" data-act="newSession">开始今日训练 →</button>
        </div>`;
    }

    return `
      <header class="top">
        <h1>开口就好 🍁</h1>
        <p>${tripLine}</p>
      </header>
      <div class="stats-row">
        <div class="stat"><div class="n">🔥 ${st}</div><div class="l">连续天数</div></div>
        <div class="stat"><div class="n">⭐ ${S.xp}</div><div class="l">经验值</div></div>
        <div class="stat"><div class="n">📗 ${Object.keys(S.srs).length}</div><div class="l">学过的句子</div></div>
      </div>
      ${main}
      <div class="card">
        <h3>每日 5 关</h3>
        <ol class="stages">${STAGES.map((s, i) => `<li class="${sess && sess.stage > i ? 'ok' : ''}"><span>${s.icon}</span>${s.name}</li>`).join('')}</ol>
      </div>
      <div class="card hint">
        <b>💡 今日小提醒</b>
        <p>${esc(dailyTip())}</p>
      </div>`;
  }
  const TIPS = [
    '听不懂时，说 "Sorry, could you say that again?" 一点也不失礼，反而会让对方觉得你很认真在听。',
    '卡壳时，先说 "Let me think for a second." 给自己一点时间，比沉默好很多。',
    '回答完一句，再问一句 "How about you?"，聊天就能继续下去。',
    '不用每个字都听懂。听到 "bag"、"card"、"tip" 这些关键词，就能猜到对方在问什么。',
    '加拿大人说 "washroom"（洗手间），比 "toilet" 更常用、更礼貌。',
    '一个字都没听懂？微笑着说 "Sorry, my English isn\'t very good." 对方通常会讲慢一点、讲简单一点。',
    '练习时大声讲出来！嘴巴熟了，到时候才说得出口。',
    '在加拿大，商品标价不含税，结账时会多出约 5%–12%，不是收错钱。',
  ];
  const dailyTip = () => TIPS[(S.daysDone + new Date().getDate()) % TIPS.length];

  // ───────── 训练 ─────────
  function vSession() {
    const s = S.session;
    if (!s) return '';
    if (s.finished) return vFinish();
    const st = STAGES[s.stage];
    const dots = STAGES.map((x, i) => `<span class="dot ${i < s.stage ? 'ok' : i === s.stage ? 'now' : ''}">${x.icon}</span>`).join('');
    let body = '';
    switch (s.stage) {
      case 0: body = vWarm(); break;
      case 1: body = vListen(); break;
      case 2: body = vQuick(); break;
      case 3: body = vRole(); break;
      case 4: body = vReview(); break;
    }
    return `
      <header class="sess-top">
        <button class="btn-close" data-act="exitSession" aria-label="离开">✕</button>
        <div class="dots">${dots}</div>
        <div class="xp">⭐ ${s.xp || 0}</div>
      </header>
      <div class="stage-title"><span>${st.icon}</span> 第 ${s.stage + 1} 关 · ${st.name}</div>
      ${R.idx === 0 && !R.phase2 ? `<div class="stage-tip">${st.tip}</div>` : ''}
      ${body}`;
  }

  // 麦克风区域（通用）
  function vMic(targets, label = '🎤 按一下，讲出来') {
    if (R.listening) {
      return `<div class="mic-area"><button class="mic on" data-act="micStop">● 正在听…（讲完按一下）</button><div class="interim">${esc(R.interim || '')}</div></div>`;
    }
    if (!R.attempted) {
      const txt = micAvailable() ? label : '✋ 我讲完了';
      return `<div class="mic-area"><button class="mic" data-act="mic">${txt}</button>${!micAvailable() ? '<p class="small muted">先大声讲出来，再按这个按钮看参考答案。</p>' : ''}</div>`;
    }
    return vFeedback(targets);
  }
  function vFeedback(targets) {
    let msg = '', cls = '';
    if (R.heard === null) {
      msg = '对照一下参考说法，你说得差不多吗？';
    } else if (R.heard === '') {
      msg = '没听到声音，靠近手机再试一次？';
      cls = 'warn';
    } else {
      const sc = R.score || 0;
      if (sc >= 0.75) { msg = '说得很好！🎉'; cls = 'good'; }
      else if (sc >= 0.45) { msg = '不错，意思到了！👍'; cls = 'good'; }
      else { msg = '说出来就是进步！对照一下参考说法，再试一次？'; cls = 'ok'; }
    }
    const heard = R.heard ? `<div class="heard">手机听到：“${esc(R.heard)}”</div>` : '';
    const models = targets.map(t => `<div class="model"><span>${wordify(t)}</span>${playBtns(t, 'B')}</div>`).join('');
    return `
      <div class="feedback ${cls}">
        <div class="msg">${msg}</div>
        ${heard}
        <div class="models-label">参考说法：</div>
        ${models}
        ${R.rt != null ? `<div class="rt">${R.rt <= 5 ? '⚡ 反应很快！' : '⏱'} 用了 ${R.rt.toFixed(1)} 秒开口</div>` : ''}
        <div class="row">
          <button class="btn-secondary" data-act="micRetry">🔁 再试一次</button>
        </div>
      </div>`;
  }

  // ① 热身
  function vWarm() {
    const s = S.session;
    const id = s.warm[R.idx];
    const p = phrase(id);
    const isRescue = id.startsWith('rescue');
    return `
      <div class="counter">${R.idx + 1} / ${s.warm.length} ${isRescue ? '<span class="pill">救命句</span>' : '<span class="pill blue">今日关键句</span>'}</div>
      <div class="card phrase">
        <div class="en">${wordify(p.en)}</div>
        <div class="zh">${esc(fill(p.zh))}</div>
        ${p.note ? `<div class="note">💡 ${esc(fill(p.note))}</div>` : ''}
        <div class="row center">${playBtns(p.en, 'B')}</div>
      </div>
      <p class="center muted small">听一次，然后跟着大声读出来</p>
      ${vMic([p.en], '🎤 按一下，跟着读')}
      <button class="btn-primary next" data-act="next">${R.idx + 1 < s.warm.length ? '下一句 →' : '完成这一关 ✓'}</button>`;
  }

  // ② 听力
  function vListen() {
    const s = S.session;
    if (R.idx >= s.dlg.length) return vListenExtra();
    const d = dialogue(s.dlg[R.idx]);
    const head = `<div class="counter">对话 ${R.idx + 1} / ${s.dlg.length} · ${esc(d.title)}</div>`;
    const controls = `
      <div class="row center">
        <button class="btn-secondary" data-act="playDlg" data-arg="slow">🐢 慢速播放</button>
        <button class="btn-secondary" data-act="playDlg" data-arg="normal">🔊 正常速度</button>
      </div>`;
    if (!R.played) {
      return `${head}
        <div class="card center">
          <div class="big-emoji">🎧</div>
          <p>先听一段对话（看不到文字）。<br>听完回答一个问题。</p>
          <button class="btn-primary big" data-act="playDlg" data-arg="slow">▶ 开始听（慢速）</button>
        </div>`;
    }
    if (R.answered === undefined || R.answered === false) {
      const q = d.question;
      return `${head}
        ${controls}
        <div class="card">
          <div class="q">❓ ${esc(fill(q.zh))}</div>
          <div class="options">${q.options.map((o, i) => `<button class="opt ${R.wrong && R.wrong.includes(i) ? 'wrong' : ''}" data-act="answer" data-arg="${i}" ${R.wrong && R.wrong.includes(i) ? 'disabled' : ''}>${esc(fill(o))}</button>`).join('')}</div>
          ${R.wrong && R.wrong.length ? '<p class="small warn-text">没关系！再听一次，留意关键词。</p>' : ''}
          ${R.showKeys ? `<div class="keys">关键词：${d.keywords.map(k => `<span class="kw">${esc(k)}</span>`).join(' ')}</div>` : `<button class="btn-link" data-act="showKeys">💡 给我提示（显示关键词）</button>`}
        </div>`;
    }
    // 已答：显示文字稿
    const lines = d.lines.map((l, i) => `
      <div class="line ${l.s === 'B' ? 'me' : ''} ${R.playing === i ? 'playing' : ''}" data-act="toggleZh" data-arg="${i}">
        <div class="who">${l.s === 'B' ? '游客' : '对方'}</div>
        <div class="en">${wordify(l.en, d.keywords)}</div>
        ${R.zhShown && R.zhShown[i] ? `<div class="zh">${esc(fill(l.zh))}</div>` : ''}
      </div>`).join('');
    return `${head}
      <div class="result-banner ${R.firstTry ? 'good' : 'ok'}">${R.firstTry ? '答对了！一次就听懂 🎉' : '找到答案了 👍'}</div>
      ${controls}
      <div class="card transcript">
        <p class="small muted">点句子的空白处看中文；点单词查意思。<mark>黄色</mark>是关键词。</p>
        ${lines}
      </div>
      <div class="card notes">
        <b>🗣 口语小知识</b>
        <ul>${d.notes.map(n => `<li>${esc(fill(n))}</li>`).join('')}</ul>
      </div>
      <p class="center small muted">建议：不看文字，用正常速度再听一次</p>
      <button class="btn-primary next" data-act="next">下一段 →</button>`;
  }
  function vListenExtra() {
    const scs = uniq(S.session.sids).map(id => SC[id]).filter(sc => sc.listen).slice(-2);
    return `
      <div class="card">
        <h3>🎬 加练：真人听力（选做）</h3>
        <p>手机朗读的声音比较标准。真人说话更快、更随意，所以每天听几分钟真人说话很重要。</p>
        ${scs.map(sc => `
          <div class="listen-item">
            <b>${sc.icon} ${esc(sc.title)}</b>
            <p class="small">留意：${esc(sc.listen.tip)}</p>
            <a class="btn-secondary block" href="${ytLink(sc.listen.q)}" target="_blank" rel="noopener">打开 YouTube 找相关视频 ↗</a>
          </div>`).join('')}
        <p class="small muted">挑一个 5 分钟左右的视频。听不懂没关系，试着听出你学过的句子。可以打开英文字幕。</p>
      </div>
      <button class="btn-primary next" data-act="next">完成这一关 ✓</button>`;
  }

  // ③ 快速反应
  function vQuick() {
    const s = S.session;
    const item = quickItem(s.quick[R.idx]);
    const head = `<div class="counter">${R.idx + 1} / ${s.quick.length}</div>`;
    if (!R.asked) {
      return `${head}
        <div class="card center">
          <div class="big-emoji">⚡</div>
          <p>对方会说一句话。<br>听完<b>马上</b>按 🎤 回答，不要先想中文！</p>
          <button class="btn-primary big" data-act="ask">▶ 准备好了，播放</button>
        </div>`;
    }
    const showText = R.showText || R.attempted;
    return `${head}
      <div class="card bubble-them">
        <div class="who">对方说：</div>
        ${showText ? `<div class="en">${wordify(item.q)}</div><div class="zh">${esc(fill(item.qzh))}</div>` : '<div class="hidden-text">（先只用耳朵听）</div>'}
        <div class="row">
          <button class="btn-icon" data-act="ask" aria-label="再听">🔊</button>
          <button class="btn-icon" data-act="askSlow" aria-label="慢速">🐢</button>
          ${!showText ? '<button class="btn-link" data-act="showText">看文字</button>' : ''}
        </div>
      </div>
      ${!R.attempted && R.t0 ? '<div class="timer"><div class="bar"></div></div>' : ''}
      ${vMic(item.answers.map(fill), '🎤 马上回答')}
      ${R.attempted ? `<button class="btn-primary next" data-act="next">${R.idx + 1 < s.quick.length ? '下一题 →' : '完成这一关 ✓'}</button>` : ''}`;
  }

  // ④ 角色扮演
  function vRole() {
    const sc = SC[S.session.rp];
    const rp = sc.roleplay;
    const steps = rp.steps;
    let chat = '';
    for (let i = 0; i <= Math.min(R.step, steps.length - 1); i++) {
      const st = steps[i];
      if (st.who === 'them') {
        const shown = (R.revealed && R.revealed[i]);
        chat += `
          <div class="chat them">
            <div class="bubble" data-act="reveal" data-arg="${i}">
              ${shown ? `<div class="en">${wordify(st.en)}</div><div class="zh">${esc(fill(st.zh))}</div>` : '<div class="hidden-text">🔊 点这里看文字</div>'}
            </div>
            <button class="btn-icon sm" data-act="say" data-text="${esc(fill(st.en))}" data-sp="A">🔊</button>
            <button class="btn-icon sm" data-act="saySlow" data-text="${esc(fill(st.en))}" data-sp="A">🐢</button>
          </div>`;
      } else if (i < R.step) {
        const said = R.said && R.said[i];
        chat += `<div class="chat me"><div class="bubble">${esc(said || fill(st.answers[0]))}</div></div>`;
      }
    }
    const cur = steps[R.step];
    let action = '';
    if (!cur) {
      action = `
        <div class="result-banner good">完成角色扮演！你刚刚完成了一整段英语对话 👏</div>
        <button class="btn-secondary block" data-act="roleAgain">🔁 再演一次（这次试试不看提示）</button>
        <button class="btn-primary next" data-act="next">完成这一关 ✓</button>`;
    } else if (cur.who === 'them') {
      action = `<button class="btn-primary next" data-act="roleNext">回应 →</button>`;
    } else {
      action = `
        <div class="card task">
          <div class="who">轮到你：</div>
          <div class="zh-task">${esc(fill(cur.zh))}</div>
        </div>
        ${vMic(cur.answers.map(fill), '🎤 按一下，讲出来')}
        ${R.attempted ? `<button class="btn-primary next" data-act="roleNext">继续 →</button>` : ''}`;
    }
    return `
      <div class="counter">${sc.icon} ${esc(rp.title)}</div>
      <div class="chatbox">${chat}</div>
      ${action}`;
  }

  // ⑤ 复习
  function buildReview() {
    const t = today();
    const due = Object.keys(S.srs).filter(id => phrase(id) && S.srs[id].due <= t);
    let items = shuffle(due).slice(0, 8);
    if (items.length < 5) items = uniq(items.concat(shuffle(S.session.warm))).slice(0, 5);
    S.session.review = items;
    save();
  }
  function vReview() {
    const s = S.session;
    if (!s.review) buildReview();
    const id = s.review[R.idx];
    const p = phrase(id);
    return `
      <div class="counter">${R.idx + 1} / ${s.review.length}</div>
      <div class="card phrase">
        <div class="small muted">用英语怎么说？</div>
        <div class="zh big">${esc(fill(p.zh))}</div>
        ${R.attempted ? '' : R.peek ? `<div class="en">${wordify(p.en)}</div><div class="row center">${playBtns(p.en, 'B')}</div>` : `<button class="btn-link" data-act="peek">想不起来？看答案</button>`}
      </div>
      ${vMic([p.en], '🎤 用英语说出来')}
      ${R.attempted || R.peek ? `
        <div class="row center rate">
          <button class="btn-secondary" data-act="rate" data-arg="0">🔁 还不熟</button>
          <button class="btn-primary" data-act="rate" data-arg="1">✅ 记得</button>
        </div>` : ''}`;
  }

  // 完成
  function vFinish() {
    const s = S.session;
    const ts = tripStatus();
    return `
      <div class="finish">
        <div class="big-emoji">🏆</div>
        <h1>第 ${s.day} 天完成！</h1>
        <p class="lead">今天获得 <b>${s.xp || 0}</b> ⭐</p>
        <div class="stats-row">
          <div class="stat"><div class="n">🔥 ${streak()}</div><div class="l">连续天数</div></div>
          <div class="stat"><div class="n">👂 ${Object.keys(S.understood).length}</div><div class="l">听懂的对话</div></div>
          <div class="stat"><div class="n">🗣 ${S.spoken}</div><div class="l">开口次数</div></div>
        </div>
        ${ts.phase === 'before' ? `<p class="lead">距离出发还有 <b>${ts.days}</b> 天，继续加油！</p>` : ''}
        <p class="muted">${esc(encourage())}</p>
        <button class="btn-primary big" data-act="go" data-arg="home">返回首页</button>
      </div>`;
  }
  const ENC = [
    '每一次开口，下次就会更容易一点。',
    '你已经比昨天的自己多说了好多句英语。',
    '听不懂不可怕，你已经知道怎样应对了。',
    '坚持就是最难的部分，而你做到了。',
    '到了加拿大，你会感谢今天的自己。',
  ];
  const encourage = () => ENC[S.daysDone % ENC.length];

  // ───────── 场景库 ─────────
  function vLibrary() {
    const card = s => `
          <button class="scn" data-act="go" data-arg="scenario:${s.id}">
            <div class="ic">${s.icon}</div>
            <div class="t">${esc(s.title)}</div>
            <div class="s">${esc(s.sub)}</div>
            <div class="p">${s.phrases.filter((_, i) => S.srs[`${s.id}:${i}`]).length} / ${s.phrases.length} 句</div>
          </button>`;
    const daily = window.SCENARIOS.filter(s => s.cat === 'daily');
    const travel = window.SCENARIOS.filter(s => s.cat !== 'daily');
    return `
      <header class="top"><h1>📚 场景库</h1><p>随时可以挑一个场景单独练习</p></header>
      ${daily.length ? `<h3 class="sec">🏠 日常口语</h3><div class="grid">${daily.map(card).join('')}</div>` : ''}
      <h3 class="sec">🍁 加拿大旅行</h3>
      <div class="grid">${travel.map(card).join('')}</div>`;
  }
  function vScenario(sid) {
    const s = SC[sid];
    return `
      <header class="top">
        <button class="btn-back" data-act="go" data-arg="library">‹ 返回</button>
        <h1>${s.icon} ${esc(s.title)}</h1>
        <p>${esc(s.intro)}</p>
      </header>
      <button class="btn-primary big block" data-act="practice" data-arg="${sid}">练这个场景（5 关）</button>
      <div class="card">
        <h3>关键句</h3>
        ${s.phrases.map(p => `
          <div class="pl">
            <div class="txt"><div class="en">${wordify(p.en)}</div><div class="zh">${esc(fill(p.zh))}</div>${p.note ? `<div class="note">💡 ${esc(fill(p.note))}</div>` : ''}</div>
            <div class="btns">${playBtns(p.en, 'B')}</div>
          </div>`).join('')}
      </div>
      ${s.dialogues.map(d => `
        <div class="card">
          <h3>🎧 ${esc(d.title)} ${S.understood[d.id] ? '✅' : ''}</h3>
          <div class="row"><button class="btn-secondary" data-act="playLines" data-arg="${d.id}" data-slow="1">🐢 慢速</button><button class="btn-secondary" data-act="playLines" data-arg="${d.id}">🔊 正常</button></div>
          <details><summary>看文字</summary>
            ${d.lines.map(l => `<div class="line ${l.s === 'B' ? 'me' : ''}"><div class="en">${wordify(l.en)}</div><div class="zh">${esc(fill(l.zh))}</div></div>`).join('')}
            <ul class="small">${d.notes.map(n => `<li>${esc(fill(n))}</li>`).join('')}</ul>
          </details>
        </div>`).join('')}
      <div class="card">
        <h3>🎬 真人听力</h3>
        <p class="small">${esc(s.listen.tip)}</p>
        <a class="btn-secondary block" href="${ytLink(s.listen.q)}" target="_blank" rel="noopener">在 YouTube 搜索相关视频 ↗</a>
      </div>`;
  }

  // ───────── 旅行模式 ─────────
  function vTravel() {
    const ts = tripStatus();
    let status;
    if (ts.phase === 'before') status = `<p>出发日期：${S.tripDate}（还有 <b>${ts.days}</b> 天）</p><p class="small muted">旅行开始后，每天会有一个实战任务。现在可以先看看，心里有个准备。</p>`;
    else if (ts.phase === 'during') status = `<p>今天是旅行第 <b>${ts.day}</b> 天！完成今天的实战任务吧 💪</p>`;
    else status = `<p>旅行结束了，欢迎回来！看看你完成了多少任务。</p>`;
    const todayIdx = ts.phase === 'during' ? ts.day - 1 : -1;
    const doneN = Object.values(S.missions).filter(Boolean).length;
    return `
      <header class="top"><h1>✈️ 旅行模式</h1>${status}</header>
      <button class="btn-primary big block" data-act="go" data-arg="rescueCard">🛟 打开救命句卡（不用网络）</button>

      <div class="card">
        <h3>📝 听不懂记录本</h3>
        <p class="small muted">在外面听到不懂的话，马上记下来，哪怕只记得几个音、用拼音或中文写都可以。晚上回酒店再一起看。</p>
        <textarea id="j-text" rows="2" placeholder="我听到：例如 “would you like a … receipt？”"></textarea>
        <input id="j-where" placeholder="当时在哪里？例如：超市收银处">
        <button class="btn-secondary block" data-act="addJournal">保存</button>
        ${S.journal.length ? `
          <div class="journal">${S.journal.slice().reverse().map((j, ri) => {
            const i = S.journal.length - 1 - ri;
            return `<div class="jitem"><div class="jd">${esc(j.date)} · ${esc(j.where || '')}</div><div>${esc(j.text)}</div><button class="btn-link danger" data-act="delJournal" data-arg="${i}">删除</button></div>`;
          }).join('')}</div>
          <button class="btn-secondary block" data-act="copyJournal">📋 复制全部记录</button>
          <p class="small muted">复制后可以发给 Claude（或者懂英语的朋友），请对方解释是什么意思、下次该怎样回应。</p>` : ''}
      </div>

      <div class="card">
        <h3>🎯 ${window.MISSIONS.length} 天实战任务（已完成 ${doneN} / ${window.MISSIONS.length}）</h3>
        ${window.MISSIONS.map((m, i) => `
          <label class="mission ${i === todayIdx ? 'today' : ''} ${S.missions[i] ? 'ok' : ''}">
            <input type="checkbox" data-act="mission" data-arg="${i}" ${S.missions[i] ? 'checked' : ''}>
            <div><div class="mt">${(() => { const d = addDays(S.tripDate, i); return `${+d.slice(5, 7)}月${+d.slice(8)}日`; })()}：${esc(fill(m.t))}</div><div class="mtip">${esc(fill(m.tip))}</div></div>
          </label>`).join('')}
      </div>

      <div class="card">
        <h3>🍁 加拿大小贴士</h3>
        <ul class="tips">
          <li><b>小费：</b>餐厅一般给 15%–18%，刷卡机上直接选。咖啡店、快餐店可以不给。</li>
          <li><b>税：</b>标价不含税。BC 省（温哥华）加约 12%，阿尔伯塔省（班夫）加 5%。加拿大没有给游客的购物退税。</li>
          <li><b>冬天开车：</b>出发前查路况（BC 省看 DriveBC，阿尔伯塔省看 511 Alberta）。山区很早天黑，尽量白天开车。油箱别等到太空才加，山区加油站之间距离远。</li>
          <li><b>国家公园：</b>进入班夫、路易斯湖要买 Parks Canada 通行证，可以网上买，也可以在公园入口买，放在车前挡风玻璃下面。</li>
          <li><b>距离和速度：</b>加拿大用公里（km）和公里/小时，汽油按升（litre）卖。</li>
          <li><b>渡轮：</b>BC Ferries 带车要按预订时间提前到码头报到，上船后车层不能停留，广播叫 "return to your vehicles" 才回车上。</li>
          <li><b>紧急电话：</b>911（报警、救护车、消防）。</li>
          <li><b>洗手间：</b>说 washroom，商场、咖啡店都有。</li>
        </ul>
      </div>`;
  }
  function vRescueCard() {
    const s = SC.rescue;
    return `
      <header class="sess-top">
        <button class="btn-close" data-act="go" data-arg="travel">✕</button>
        <div class="dots">🛟 救命句卡</div><div></div>
      </header>
      <p class="center muted small">点 🔊 可以直接播放给对方听</p>
      ${s.phrases.map(p => `
        <div class="card rescue">
          <div class="en">${wordify(p.en)}</div>
          <div class="zh">${esc(fill(p.zh))}</div>
          <div class="row">${playBtns(p.en, 'B')}</div>
        </div>`).join('')}`;
  }

  // ───────── 进步 ─────────
  function vProgress() {
    const t = today();
    const days = [];
    for (let i = 27; i >= 0; i--) {
      const d = addDays(t, -i);
      days.push(`<div class="day ${S.dates[d] && S.dates[d].done ? 'ok' : ''} ${d === t ? 'now' : ''}" title="${d}">${+d.slice(8)}</div>`);
    }
    const mastered = Object.values(S.srs).filter(r => r.box >= 3).length;
    const totalDlg = window.SCENARIOS.reduce((n, s) => n + s.dialogues.length, 0);
    return `
      <header class="top"><h1>📈 我的进步</h1><p>你的目标：听得懂、能回应、不再哑口无言</p></header>
      <div class="stats-grid">
        <div class="stat"><div class="n">👂 ${Object.keys(S.understood).length}<small> / ${totalDlg}</small></div><div class="l">听懂的对话</div></div>
        <div class="stat"><div class="n">🗣 ${S.spoken}</div><div class="l">开口回应次数</div></div>
        <div class="stat"><div class="n">📗 ${Object.keys(S.srs).length}</div><div class="l">学过的句子</div></div>
        <div class="stat"><div class="n">💎 ${mastered}</div><div class="l">已掌握的句子</div></div>
        <div class="stat"><div class="n">🔥 ${streak()}</div><div class="l">连续天数</div></div>
        <div class="stat"><div class="n">📅 ${S.daysDone}<small> / 30</small></div><div class="l">冲刺计划进度</div></div>
      </div>
      <div class="card">
        <h3>最近 4 周</h3>
        <div class="cal">${days.join('')}</div>
      </div>
      <div class="card">
        <h3>30 日冲刺计划</h3>
        <ol class="plan">${window.PLAN.map((p, i) => `<li class="${i < S.daysDone ? 'ok' : i === S.daysDone ? 'now' : ''}">${i < S.daysDone ? '✅' : i === S.daysDone ? '👉' : '⬜'} 第 ${i + 1} 天 · ${esc(p.t)}</li>`).join('')}</ol>
      </div>
      <button class="btn-secondary block" data-act="go" data-arg="words">📒 生词本（${Object.keys(S.words || {}).length} 个）</button>
      <button class="btn-secondary block" data-act="go" data-arg="settings">⚙️ 设置（名字、声音、语速）</button>`;
  }

  // ───────── 生词本 ─────────
  function vWords() {
    const ws = Object.entries(S.words || {}).sort((a, b) => (b[1].date || '').localeCompare(a[1].date || ''));
    return `
      <header class="top"><button class="btn-back" data-act="go" data-arg="progress">‹ 返回</button><h1>📒 生词本</h1>
      <p>练习时点任何英文单词，都可以查意思、加入这里。</p></header>
      <div class="card">
        ${ws.length ? ws.map(([w, v]) => `
          <div class="pl">
            <div class="txt"><div class="en">${esc(w)}</div><div class="zh">${esc(v.zh || (lookup(w) || {}).zh || '')}</div></div>
            <div class="btns"><button class="btn-icon" data-act="say" data-text="${esc(w)}" data-sp="B">🔊</button></div>
            <button class="btn-link danger" data-act="delWord" data-arg="${esc(w)}">删除</button>
          </div>`).join('') : '<p class="muted">还没有生词。练习时点一下不认识的单词试试！</p>'}
      </div>`;
  }

  // ───────── 设置 ─────────
  function vSettings() {
    const st = S.settings;
    const cityVal = `${st.city}|${st.cityZh}`;
    const isPreset = CITIES.some(([en, zh]) => `${en}|${zh}` === cityVal);
    return `
      <header class="top"><button class="btn-back" data-act="go" data-arg="progress">‹ 返回</button><h1>⚙️ 设置</h1></header>
      <div class="card">
        <label>你来自哪里</label>
        <select id="s-city">${CITIES.map(([en, zh]) => `<option value="${en}|${zh}" ${`${en}|${zh}` === cityVal ? 'selected' : ''}>${zh}（${en}）</option>`).join('')}${!isPreset ? `<option value="${esc(cityVal)}" selected>${esc(st.cityZh)}</option>` : ''}</select>
        <label>你的姓（拼音）</label>
        <input id="s-surname" value="${esc(st.surname)}">
        <label>出发日期</label>
        <input id="s-trip" type="date" value="${S.tripDate}">
        <label>正常语速：<span id="rate-v">${st.rate.toFixed(2)}</span></label>
        <input id="s-rate" type="range" min="0.6" max="1.15" step="0.05" value="${st.rate}">
        <label>对方的声音</label>
        <select id="s-voiceA"></select>
        <label>你（游客）的声音</label>
        <select id="s-voiceB"></select>
        <button class="btn-secondary block" data-act="testVoice">🔊 试听</button>
        <label class="check"><input type="checkbox" id="s-nomic" ${st.noMic ? 'checked' : ''}> 不用麦克风（自己讲完再看答案）</label>
        ${!Speech.canListen ? '<p class="small warn-text">这个浏览器不支持语音识别，会自动使用“自己对照答案”的方式。iPhone 请用 Safari 打开。</p>' : ''}
        <button class="btn-primary block" data-act="saveSettings">保存</button>
      </div>
      <div class="card">
        <h3>数据</h3>
        <p class="small muted">所有学习记录只保存在这部手机的浏览器里。</p>
        <button class="btn-secondary block danger" data-act="resetAll">清除所有记录，重新开始</button>
      </div>`;
  }
  function fillVoiceOptions() {
    const vs = Speech.getVoices();
    const opts = sel => `<option value="">自动选择</option>` + vs.map(v => `<option value="${esc(v.name)}" ${v.name === sel ? 'selected' : ''}>${esc(v.name)}（${esc(v.lang)}）</option>`).join('');
    const a = $('#s-voiceA'), b = $('#s-voiceB');
    if (a) a.innerHTML = opts(S.settings.voiceA);
    if (b) b.innerHTML = opts(S.settings.voiceB);
    const r = $('#s-rate');
    if (r) r.oninput = () => { $('#rate-v').textContent = (+r.value).toFixed(2); };
  }

  // ───────── 训练流程控制 ─────────
  function resetR(keepIdx) {
    const idx = keepIdx ? R.idx : 0;
    R = { idx };
  }
  function startStage() {
    resetR();
    const s = S.session;
    if (s.stage === 3) { R.step = 0; R.revealed = {}; R.said = {}; playRoleStep(); }
    if (s.stage === 4 && !s.review) buildReview();
  }
  function finishStage() {
    const s = S.session;
    s.stage++;
    if (s.stage >= 5) finishSession();
    save();
    ding(true);
    startStage();
    render();
    window.scrollTo(0, 0);
  }
  function finishSession() {
    const s = S.session;
    s.finished = true;
    const t = today();
    S.dates[t] = S.dates[t] || { xp: 0, done: false };
    S.dates[t].done = true;
    if (!s.custom && !s.dailyMode) S.daysDone++;
    if (!s.custom && s.daily) S.dailyIdx = (S.dailyIdx || 0) + 1;
    save();
    setTimeout(confetti, 200);
  }
  function nextItem() {
    const s = S.session;
    if (s.stage === 0) { srsAdd(s.warm[R.idx]); save(); }
    const len = [s.warm.length, s.dlg.length + 1, s.quick.length, 1, (s.review || []).length][s.stage];
    if (s.stage === 3 || R.idx + 1 >= len) return finishStage();
    const idx = R.idx + 1;
    R = { idx };
    render();
    window.scrollTo(0, 0);
    if (s.stage === 0) say(phrase(s.warm[idx]).en, { speaker: 'B' });
  }

  async function doMic() {
    Speech.unlock();
    const targets = currentTargets();
    if (!micAvailable()) {
      R.attempted = true; R.heard = null;
      if (S.session.stage === 2 && R.t0) R.rt = (Date.now() - R.t0) / 1000;
      awardSpeak(null);
      render();
      return;
    }
    if (S.session.stage === 2 && R.t0 && R.rt == null) R.rt = (Date.now() - R.t0) / 1000;
    R.listening = true; R.interim = '';
    render();
    const text = await Speech.listen({
      onInterim: t => { R.interim = t; const el = document.querySelector('.interim'); if (el) el.textContent = t; },
      onDenied: () => { S.settings.noMic = true; save(); alert('没有麦克风权限。之后会改用“自己讲完再看答案”的方式。\n\n如想开启：iPhone 设置 → Safari → 麦克风 → 允许。'); },
    });
    R.listening = false;
    R.attempted = true;
    R.heard = text;
    if (text) {
      const m = Speech.bestMatch(text, targets);
      R.score = m.score;
      if (S.session.stage === 3) { R.said = R.said || {}; R.said[R.step] = text; }
    }
    awardSpeak(text);
    render();
  }
  function awardSpeak(text) {
    const st = S.session.stage;
    if (text === '') return;
    S.spoken++;
    let xp = 2;
    if (st === 2) { xp = 5; if (R.rt != null && R.rt <= 5) xp += 3; }
    if (st === 3) xp = 5;
    if (text && R.score >= 0.6) { xp += 2; ding(true); }
    addXP(xp);
  }
  function currentTargets() {
    const s = S.session;
    switch (s.stage) {
      case 0: return [fill(phrase(s.warm[R.idx]).en)];
      case 2: return quickItem(s.quick[R.idx]).answers.map(fill);
      case 3: return SC[s.rp].roleplay.steps[R.step].answers.map(fill);
      case 4: return [fill(phrase(s.review[R.idx]).en)];
    }
    return [];
  }
  function playRoleStep() {
    const steps = SC[S.session.rp].roleplay.steps;
    const st = steps[R.step];
    if (st && st.who === 'them') say(st.en, { speaker: 'A' });
  }

  // ───────── 点击事件 ─────────
  const A = {
    go(arg) {
      if (arg.startsWith('scenario:')) return go('scenario', arg.split(':')[1]);
      go(arg);
    },
    say(_, el) { Speech.unlock(); Speech.stopLines(); Speech.say(el.dataset.text, { settings: S.settings, speaker: el.dataset.sp }); },
    saySlow(_, el) { Speech.unlock(); Speech.stopLines(); Speech.say(el.dataset.text, { settings: S.settings, speaker: el.dataset.sp, slow: true }); },

    finishOnboard() {
      Speech.unlock();
      const [city, cityZh] = $('#ob-city').value.split('|');
      const sn = $('#ob-surname').value.trim();
      S.settings.city = city; S.settings.cityZh = cityZh;
      if (sn) S.settings.surname = sn.charAt(0).toUpperCase() + sn.slice(1);
      if ($('#ob-trip').value) S.tripDate = $('#ob-trip').value;
      S.setup = true;
      save();
      go('home');
      say("Welcome! Let's practice together.", { speaker: 'A' });
    },

    newSession() { Speech.unlock(); buildSession(); startStage(); go('session'); if (S.session.stage === 0) say(phrase(S.session.warm[0]).en, { speaker: 'B' }); },
    startSession() { Speech.unlock(); startStage(); go('session'); if (S.session.stage === 0) say(phrase(S.session.warm[0]).en, { speaker: 'B' }); },
    practice(sid) { Speech.unlock(); buildSession({ scenario: sid }); startStage(); go('session'); say(phrase(S.session.warm[0]).en, { speaker: 'B' }); },
    exitSession() { Speech.stopLines(); Speech.stopListening(); go('home'); },

    next() { Speech.stopLines(); nextItem(); },
    mic() { doMic(); },
    micStop() { Speech.stopListening(); },
    micRetry() { R.attempted = false; R.heard = undefined; R.score = 0; if (S.session.stage === 2) { R.rt = null; R.t0 = Date.now(); } render(); },

    // 听力
    playDlg(arg) {
      Speech.unlock();
      const d = dialogue(S.session.dlg[R.idx]);
      const first = !R.played;
      R.played = true;
      if (first) render();
      Speech.sayLines(d.lines.map(l => ({ s: l.s, en: fill(l.en) })), {
        settings: S.settings, slow: arg === 'slow',
        onLine: i => { if (R.answered) { R.playing = i; document.querySelectorAll('.transcript .line').forEach((el, j) => el.classList.toggle('playing', j === i)); } },
      });
    },
    showKeys() { R.showKeys = true; render(); },
    answer(arg) {
      const d = dialogue(S.session.dlg[R.idx]);
      const i = +arg;
      if (i === d.question.answer) {
        R.answered = true;
        R.firstTry = !(R.wrong && R.wrong.length);
        if (R.firstTry) { S.understood[d.id] = true; addXP(10); } else addXP(5);
        ding(true);
        Speech.stopLines();
      } else {
        R.wrong = (R.wrong || []).concat(i);
        ding(false);
        if (R.wrong.length >= d.question.options.length - 1) { R.answered = true; R.firstTry = false; addXP(3); }
      }
      save();
      render();
    },
    toggleZh(arg) { R.zhShown = R.zhShown || {}; R.zhShown[arg] = !R.zhShown[arg]; render(); },

    // 快速反应
    async ask() {
      Speech.unlock();
      const item = quickItem(S.session.quick[R.idx]);
      const firstAsk = !R.asked;
      R.asked = true;
      if (firstAsk) { R.t0 = null; render(); }
      await say(item.q, { speaker: 'A' });
      if (!R.attempted) { R.t0 = Date.now(); render(); }
    },
    async askSlow() {
      const item = quickItem(S.session.quick[R.idx]);
      await say(item.q, { speaker: 'A', slow: true });
      if (!R.attempted) { R.t0 = Date.now(); render(); }
    },
    showText() { R.showText = true; render(); },

    // 角色扮演
    reveal(arg) { R.revealed[arg] = true; render(); },
    roleNext() {
      const steps = SC[S.session.rp].roleplay.steps;
      R.step++;
      R.attempted = false; R.heard = undefined; R.score = 0;
      render();
      playRoleStep();
      const box = document.querySelector('.chatbox');
      if (box) box.lastElementChild && box.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (R.step >= steps.length) ding(true);
    },
    roleAgain() { R = { idx: 0, step: 0, revealed: {}, said: {}, phase2: true }; render(); playRoleStep(); },

    // 复习
    peek() { R.peek = true; render(); say(phrase(S.session.review[R.idx]).en, { speaker: 'B' }); },
    rate(arg) {
      const id = S.session.review[R.idx];
      srsRate(id, arg === '1');
      if (arg === '1') addXP(3);
      nextItem();
    },

    // 查词、生词本
    word(arg) { openWord(arg); },
    closeWord() { closeWord(); },
    noop() {},
    saveWord(arg) {
      S.words = S.words || {};
      if (S.words[arg]) delete S.words[arg];
      else { const h = lookup(arg); S.words[arg] = { zh: h ? h.zh : '', date: today() }; ding(true); }
      save(); openWord(arg);
    },
    delWord(arg) { if (S.words) { delete S.words[arg]; save(); render(); } },

    // 旅行
    addJournal() {
      const text = $('#j-text').value.trim();
      if (!text) return;
      S.journal.push({ date: today(), text, where: $('#j-where').value.trim() });
      save(); render();
    },
    delJournal(arg) { if (confirm('确定删除这条记录？')) { S.journal.splice(+arg, 1); save(); render(); } },
    copyJournal() {
      const txt = '我在加拿大旅行时听到这些英语，但听不懂。请帮我解释意思，并告诉我下次可以怎样简单回应：\n\n' +
        S.journal.map((j, i) => `${i + 1}. （${j.where || '不记得在哪里'}）${j.text}`).join('\n');
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => alert('已复制！'), () => prompt('请长按复制：', txt));
    },
    mission(arg, el) { S.missions[arg] = el.checked; save(); if (el.checked) { ding(true); addXP(20); } render(); },

    // 设置
    testVoice() {
      Speech.unlock();
      const tmp = { ...S.settings, voiceA: $('#s-voiceA').value, voiceB: $('#s-voiceB').value, rate: +$('#s-rate').value };
      Speech.sayLines([{ s: 'A', en: 'Hi there! How are you doing today?' }, { s: 'B', en: "Good, thanks. How are you?" }], { settings: tmp });
    },
    saveSettings() {
      const [city, cityZh] = $('#s-city').value.split('|');
      const sn = $('#s-surname').value.trim();
      Object.assign(S.settings, {
        city, cityZh,
        surname: sn ? sn.charAt(0).toUpperCase() + sn.slice(1) : S.settings.surname,
        rate: +$('#s-rate').value, voiceA: $('#s-voiceA').value, voiceB: $('#s-voiceB').value,
        noMic: $('#s-nomic').checked,
      });
      if ($('#s-trip').value) S.tripDate = $('#s-trip').value;
      save();
      alert('已保存 ✓');
      go('progress');
    },
    resetAll() {
      if (confirm('确定要清除所有学习记录吗？这个操作不能撤销。')) {
        localStorage.removeItem(KEY);
        S = load();
        go('onboard');
      }
    },
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (el.tagName === 'INPUT' && el.type === 'checkbox') return; // 由 change 处理
    if (A[act]) { e.preventDefault(); A[act](el.dataset.arg, el); }
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset && el.dataset.act === 'mission') A.mission(el.dataset.arg, el);
  });
  // 场景库里播放整段对话
  A.playLines = (id, el) => {
    Speech.unlock();
    const d = dialogue(id);
    Speech.sayLines(d.lines.map(l => ({ s: l.s, en: fill(l.en) })), { settings: S.settings, slow: !!el.dataset.slow });
  };

  // 如果有旧的未完成训练（不是今天的），丢弃
  if (S.session && S.session.date !== today()) { S.session = null; save(); }

  render();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
