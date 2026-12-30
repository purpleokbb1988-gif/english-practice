#!/usr/bin/env python3
"""用 Mac 的高音质声音，把网页里的英文预先生成音频文件（audio/*.m4a）和清单 js/audio-index.js。
用法：python3 tools/gen_audio.py "Ava (Premium)" "Evan (Enhanced)"
  第 1 个声音：你（游客/学习者）和单词；第 2 个声音：对方。已生成的文件会跳过。
"""
import hashlib, json, os, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
voice_me, voice_them = sys.argv[1], sys.argv[2]
VOICE = {'B': voice_me, 'W': voice_me, 'A': voice_them}
tmp_json = os.path.join(tempfile.mkdtemp(), 'texts.json')
print(subprocess.run(['osascript', '-l', 'JavaScript', os.path.join(ROOT, 'tools/list-texts.js'), ROOT, tmp_json], capture_output=True, text=True, check=True).stdout.strip())
keys = json.load(open(tmp_json))
os.makedirs(os.path.join(ROOT, 'audio'), exist_ok=True)

def fname(key):
    return hashlib.sha1((VOICE[key[0]] + '|' + key).encode()).hexdigest()[:12] + '.m4a'

def gen(key):
    role, text = key.split('|', 1)
    out = os.path.join(ROOT, 'audio', fname(key))
    if os.path.exists(out):
        return key, 'skip'
    with tempfile.TemporaryDirectory() as d:
        aiff = os.path.join(d, 'a.aiff')
        speak = text.replace('…', ', ').replace('...', ', ')
        subprocess.run(['say', '-v', VOICE[role], '-o', aiff, '--', speak], check=True)
        subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', '-c', '1', '-b', '32000', aiff, out], check=True)
    return key, 'new'

with ThreadPoolExecutor(max_workers=4) as ex:
    results = list(ex.map(gen, keys))
new = sum(1 for _, r in results if r == 'new')
index = {k: fname(k) for k in keys}
with open(os.path.join(ROOT, 'js/audio-index.js'), 'w') as f:
    f.write('// 预先生成的音频清单：说话人|英文 → 文件名\nwindow.AUDIO_INDEX = ' + json.dumps(index, ensure_ascii=False) + ';\n')
# 删除已不再使用的旧文件
used = set(index.values())
old = [x for x in os.listdir(os.path.join(ROOT, 'audio')) if x.endswith('.m4a') and x not in used]
for x in old:
    os.remove(os.path.join(ROOT, 'audio', x))
print(f'total {len(keys)}, new {new}, removed {len(old)}')
