// 列出网页里所有需要读出来的英文（含说话人），给 gen_audio.py 用
// 用法：osascript -l JavaScript tools/list-texts.js <项目文件夹> <输出 json>
function run(argv) {
  ObjC.import('Foundation');
  const dir = argv[0] + '/js/';
  const rd = f => $.NSString.stringWithContentsOfFileEncodingError(dir + f, 4, null).js;
  globalThis.window = {}; const window = globalThis.window;
  eval(rd('content.js'));
  ['daily-talk.js', 'daily-life.js', 'daily-home.js', 'glossary.js'].forEach(f => eval(rd(f)));
  const out = {};
  const add = (role, t) => { if (t && !/\{[a-zA-Z]+\}/.test(t)) out[role + '|' + t] = 1; };
  window.SCENARIOS.forEach(s => {
    s.phrases.forEach(p => add('B', p.en));
    s.dialogues.forEach(d => d.lines.forEach(l => add(l.s, l.en)));
    s.quick.forEach(q => { add('A', q.q); q.answers.forEach(a => add('B', a)); });
    s.roleplay.steps.forEach(st => { if (st.en) add('A', st.en); (st.answers || []).forEach(a => add('B', a)); });
  });
  Object.keys(window.GLOSSARY).forEach(w => add('W', w));
  ['Hi there! How are you doing today?', "Good, thanks. How are you?", "Welcome! Let's practice together."].forEach((t, i) => add(i === 1 ? 'B' : 'A', t));
  const json = JSON.stringify(Object.keys(out));
  $.NSString.alloc.initWithUTF8String(json).writeToFileAtomicallyEncodingError(argv[1], true, 4, null);
  return Object.keys(out).length + ' items';
}
