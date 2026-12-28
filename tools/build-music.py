"""Composes the music with ACE-Step 1.5 and finds how it can go round.

Needs Python 3.12 with torch 2.10 and the requirements of github.com/ACE-Music/ACE-Step-1.5, a copy of that project, and its
turbo model, VAE and text encoder from huggingface.co/ACE-Music/Ace-Step1.5. No graphics card: a minute of music takes about
five minutes and 8 GB of memory.
  python tools/build-music.py compose ACE-STEP-FOLDER MODELS-FOLDER riding out.wav [seed]
  python tools/build-music.py loop riding out.wav        writes public/riding.m4a and src/audio/music.json
"""
import os, subprocess, sys, tempfile

TUNES = { # bars composed, beats a minute, seed, key, words
    'riding': (16, 160, 12, 'E minor', 'energetic surf rock instrumental, twangy spring reverb electric guitar lead, driving tom drums, punchy bass, exhilarating, bright, clean live recording'),
    'waiting': (16, 80, 21, 'A major', 'laid back beach instrumental, fingerpicked acoustic guitar, soft lap slide guitar, gentle shaker, warm, calm, dreamy, late afternoon, clean recording'),
}

def compose(project, models, name, out, seed=None):
    sys.path.insert(0, project)
    os.environ.update(HF_HUB_OFFLINE='1', ACESTEP_CHECKPOINTS_DIR=models, ACESTEP_VAE_DECODE_CHUNK_SIZE='160')
    import torch
    from acestep.handler import AceStepHandler
    from acestep.inference import GenerationConfig, GenerationParams, generate_music
    class Half(AceStepHandler):
        dtype = property(lambda s: torch.bfloat16, lambda s, v: None) # as it is stored; twice that does not fit
    bars, bpm, usual, key, words = TUNES[name]
    seed = int(seed or usual)
    h = Half()
    h.initialize_service(project_root=os.path.dirname(models), config_path='acestep-v15-turbo', device='cpu')
    with tempfile.TemporaryDirectory() as d:
        r = generate_music(h, None, GenerationParams(
            caption=words, lyrics='[Instrumental]', instrumental=True, bpm=bpm, keyscale=key, timesignature='4', duration=bars * 240 / bpm + 10, inference_steps=8,
            seed=seed, thinking=False, use_cot_metas=False, use_cot_caption=False, use_cot_language=False,
        ), GenerationConfig(batch_size=1, use_random_seed=False, seeds=[seed], audio_format='wav'), save_dir=d)
        if not r.success: sys.exit(r.error)
        os.replace(r.audios[0]['path'], out)

def loop(name, wav):
    import json, numpy as np, soundfile as sf
    x, rate = sf.read(wav)
    _, bpm, *_ = TUNES[name]
    mono = x.mean(1)
    long = 8192
    def look(at): # what is heard around a moment
        w = mono[at - long:at + long]
        return np.stack([np.log1p(50 * np.abs(np.fft.rfft(w[i:i + 4096] * np.hanning(4096)))[:900]) for i in range(0, 2 * long - 4095, 1024)])
    # It starts on the first hit, because he has just stood up.
    hop = rate // 200
    level = np.sqrt([np.mean(mono[i:i + 2 * hop] ** 2) for i in range(0, len(mono) - 2 * hop, hop)])
    start = max(0, int(np.argmax(level > 0.35 * np.quantile(level, 0.9))) * hop - rate // 100)
    # The tune repeats itself. Find two moments, the further apart the better, a number of bars apart, that sound the same, and go from the later back to the earlier.
    step, end = rate // 25, len(x) - int(2.5 * rate)
    seen = {s: look(s) for s in range(start + long, end - long, step)}
    found = []
    for bars in range(6, 25):
        n = round(bars * 240 / bpm * rate)
        for s in seen:
            if s + n < end - long: found.append((np.abs(seen[s] - look(s + n)).mean() + 2 / bars, s, n, bars))
    _, s, n, bars = min(found)
    apart = np.abs(look(s) - look(s + n)).mean()
    usual = np.mean([np.abs(a - b).mean() for a, b in zip(list(seen.values())[::3], list(seen.values())[::-3])])
    fade = int(0.03 * rate)
    k = np.linspace(0, 1, fade)[:, None] * np.pi / 2
    body = x[start:s + n].copy()
    body[-fade:] = body[-fade:] * np.cos(k) + x[s - fade:s] * np.sin(k)
    # Compressed sound does not start exactly where it says, so a little of what comes next follows the end.
    body = np.concatenate([body, x[s:s + rate // 4]])
    with tempfile.NamedTemporaryFile(suffix='.wav') as f:
        sf.write(f.name, body, rate)
        subprocess.check_call(['ffmpeg', '-y', '-loglevel', 'error', '-i', f.name, '-af', 'volume=-1.5dB', '-c:a', 'aac', '-b:a', '112k', '-movflags', '+faststart', f'public/{name}.m4a'])
    where = 'src/audio/music.json'
    all = json.load(open(where)) if os.path.exists(where) else {}
    all[name] = {'from': round((s - start) / rate, 5), 'long': round(n / rate, 5)}
    json.dump(all, open(where, 'w'), indent=1)
    print(f'{name}: {(s + n - start) / rate:.1f} s, then the last {bars} bars again; the two ends differ by {apart:.2f}, any two moments by {usual:.2f}')

globals()[sys.argv[1]](*sys.argv[2:])
