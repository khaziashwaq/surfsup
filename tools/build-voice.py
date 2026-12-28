"""Records Kai. Reads the lines in src/game/kai.ts and writes public/voice.m4a and src/audio/voice.json.

Needs Python 3.12 with kokoro (github.com/hexgrad/kokoro), torch 2.10, soundfile, scipy and transformers, and node and
ffmpeg. From the project folder: python tools/build-voice.py
Every line is played back to a speech recogniser; the ones it mishears are listed, to be reworded or listened to.
"""
import difflib, json, re, subprocess, tempfile
import numpy as np, soundfile as sf
from kokoro import KPipeline
from scipy.signal import resample_poly
from transformers import pipeline

RATE, VOICE = 24000, 'am_puck'
QUICK = {'paddle', 'up', 'tube', 'out', 'first', 'turnround'}
lines = json.loads(subprocess.check_output(['node', '--no-warnings', '-e', "import('./src/game/kai.ts').then(m=>console.log(JSON.stringify(m.LINES)))"]))
speak = KPipeline(lang_code='a', repo_id='hexgrad/Kokoro-82M')
hear = pipeline('automatic-speech-recognition', 'openai/whisper-base.en')
words = lambda s: re.sub(r"[^a-z ]", '', s.lower().replace('-', ' ')).split()

out, at, where = [], 0, {}
for cue, said in lines.items():
    for line in said:
        a = np.concatenate([r.audio.numpy() for r in speak(line, voice=VOICE, speed=1.08 if cue in QUICK else 1.0)])
        loud = np.flatnonzero(np.abs(a) > 0.004)
        a = a[max(0, loud[0] - 1200):loud[-1] + 2400]
        voiced = a[np.abs(a) > 0.02]
        a = np.tanh(a * 0.16 / np.sqrt((voiced ** 2).mean()) * 1.15) # all as loud as each other
        a[:120] *= np.linspace(0, 1, 120); a[-1200:] *= np.linspace(1, 0, 1200)
        got = hear(np.pad(resample_poly(a, 2, 3), 8000).astype('float32'))['text']
        if difflib.SequenceMatcher(None, words(line), words(got)).ratio() < 0.85: print('misheard:', line, '->', got)
        where[line] = [round(at / RATE, 3), round(len(a) / RATE, 3)]
        gap = np.zeros(int(RATE * 0.25))
        out += [a, gap]; at += len(a) + len(gap)
with tempfile.NamedTemporaryFile(suffix='.wav') as f:
    sf.write(f.name, np.concatenate(out), RATE)
    subprocess.check_call(['ffmpeg', '-y', '-loglevel', 'error', '-i', f.name, '-ac', '1', '-c:a', 'aac', '-b:a', '56k', '-movflags', '+faststart', 'public/voice.m4a'])
json.dump(where, open('src/audio/voice.json', 'w'), indent=1)
print(len(where), 'lines', round(at / RATE), 's, longest', max(v[1] for v in where.values()))
