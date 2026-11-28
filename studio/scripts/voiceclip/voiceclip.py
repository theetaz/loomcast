"""voiceclip: fast local voice cloning on Apple Silicon (VoxCPM2 on MLX, 8-bit).

Commands:
  voiceclip say "text" -o out.wav [--voice NAME] [--steps N] [--seed N] [--words]
  voiceclip script script.json -o vo.mp3 [--voice NAME] [--words words.json]
  voiceclip serve            keep the model loaded so every request starts at once
  voiceclip stop             stop a running server
  voiceclip voices           list voices
  voiceclip add-voice NAME clip.wav [--max-seconds 20]

say and script use a running server when there is one, and otherwise load the
model in this process (about 15 s). Output is 48 kHz. .mp3 output is normalised to
-16 LUFS. Word timings come from the local Whisper model.

Configuration comes from the environment (or ~/.config/voiceclip/env):
  VOICECLIP_MODEL        local VoxCPM2 model directory (required)
  VOICECLIP_VOICES       directory of reference clips, one <name>.wav per voice
  VOICECLIP_WHISPER      Whisper model repo id for word timings
  VOICECLIP_PORT         server port (default 3910)
"""

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

SR = 48000
LEAD_IN = 0.15


def load_env():
    path = os.path.expanduser("~/.config/voiceclip/env")
    if os.path.exists(path):
        for line in open(path):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"'))
    os.environ.setdefault("HF_HUB_OFFLINE", "1")


load_env()
PORT = int(os.environ.get("VOICECLIP_PORT", "3910"))
VOICES = os.path.expanduser(os.environ.get("VOICECLIP_VOICES", "~/.config/voiceclip/voices"))
WHISPER = os.environ.get("VOICECLIP_WHISPER", "mlx-community/whisper-large-v3-turbo")


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- engine

class Engine:
    """Holds the quantised model; generation is serialised with a lock."""

    def __init__(self):
        import mlx.core as mx
        import mlx.nn as nn
        from mlx_audio.tts.utils import load

        model_dir = os.environ.get("VOICECLIP_MODEL")
        if not model_dir or not os.path.isdir(model_dir):
            sys.exit("VOICECLIP_MODEL is not set to a model directory")
        t = time.time()
        self.mx = mx
        self.model = load(model_dir)
        nn.quantize(self.model, group_size=64, bits=8, class_predicate=lambda p, m: (
            isinstance(m, nn.Linear) and not p.startswith("audio_vae")
            and m.weight.shape[-1] % 64 == 0))
        mx.eval(self.model.parameters())
        self._cache_reference_encoding()
        self.lock = threading.Lock()
        log(f"voiceclip: model ready in {time.time() - t:.1f}s")

    def _cache_reference_encoding(self):
        """Encode each reference clip once instead of on every line."""
        encode, cache = self.model._encode_wav, {}

        def cached(audio_input, padding_mode="right", trim_silence_vad=False):
            if not isinstance(audio_input, str):
                return encode(audio_input, padding_mode, trim_silence_vad)
            key = (audio_input, os.path.getmtime(audio_input), padding_mode, trim_silence_vad)
            if key not in cache:
                cache[key] = encode(audio_input, padding_mode, trim_silence_vad)
            return cache[key]

        self.model._encode_wav = cached

    def speak(self, text, voice, steps=5, seed=None, cfg=2.0):
        import numpy as np

        ref = voice_path(voice)
        with self.lock:
            if seed is not None:
                self.mx.random.seed(seed)
            parts = self.model.generate(text=text, ref_audio=ref,
                                        inference_timesteps=steps, cfg_value=cfg)
            audio = np.concatenate([np.array(p.audio, dtype=np.float32) for p in parts])
        return trim(audio)


def trim(audio, threshold=0.01, pad=0.04):
    """Cut leading and trailing silence, keeping a short pad."""
    import numpy as np

    loud = np.where(np.abs(audio) > threshold)[0]
    if len(loud) == 0:
        return audio
    start = max(0, loud[0] - int(pad * SR))
    end = min(len(audio), loud[-1] + int(pad * SR))
    return audio[start:end]


def voice_path(name):
    path = name if os.path.isfile(name) else os.path.join(VOICES, f"{name}.wav")
    if not os.path.isfile(path):
        sys.exit(f"voice not found: {name} (looked in {VOICES})")
    return os.path.abspath(path)


# ---------------------------------------------------------------- jobs

def write_audio(audio, out):
    """Write .wav directly; anything else goes through ffmpeg with loudness normalisation."""
    import soundfile as sf

    out = os.path.abspath(out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if out.endswith(".wav"):
        sf.write(out, audio, SR)
        return out
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        sf.write(tmp.name, audio, SR)
    subprocess.check_call(["ffmpeg", "-v", "error", "-y", "-i", tmp.name,
                           "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", str(SR), out])
    os.unlink(tmp.name)
    return out


def word_timings(path, script_words=None):
    """Word start/end times from Whisper, respelled to the script's words when given."""
    import mlx_whisper

    result = mlx_whisper.transcribe(path, path_or_hf_repo=WHISPER, word_timestamps=True,
                                    language="en")
    heard = [{"word": w["word"].strip(), "start": round(w["start"], 3), "end": round(w["end"], 3)}
             for seg in result["segments"] for w in seg.get("words", [])]
    if not script_words:
        return heard, result["text"].strip()
    import difflib

    norm = lambda w: re.sub(r"[^a-z0-9]", "", w.lower())
    match = difflib.SequenceMatcher(a=[norm(w) for w in script_words],
                                    b=[norm(w["word"]) for w in heard], autojunk=False)
    timed = [None] * len(script_words)
    for a, b, size in match.get_matching_blocks():
        for k in range(size):
            timed[a + k] = heard[b + k]
    # Script words Whisper merged ("seat belt" -> "seatbelt") share that heard word.
    for tag, a1, a2, b1, b2 in match.get_opcodes():
        if tag == "replace" and b2 - b1 == 1 and "".join(norm(w) for w in script_words[a1:a2]) == norm(heard[b1]["word"]):
            h, n = heard[b1], a2 - a1
            step = (h["end"] - h["start"]) / n
            for k in range(n):
                timed[a1 + k] = {"start": round(h["start"] + k * step, 3), "end": round(h["start"] + (k + 1) * step, 3)}
    # Other words Whisper heard differently take the time between their neighbours.
    out = []
    for i, word in enumerate(script_words):
        if timed[i]:
            out.append({"word": word, "start": timed[i]["start"], "end": timed[i]["end"]})
        else:
            prev = next((timed[j]["end"] for j in range(i - 1, -1, -1) if timed[j]), 0.0)
            nxt = next((timed[j]["start"] for j in range(i + 1, len(timed)) if timed[j]), prev)
            out.append({"word": word, "start": prev, "end": max(prev, nxt), "estimated": True})
    return out, result["text"].strip()


def job_say(engine, req):
    t = time.time()
    audio = engine.speak(req["text"], req["voice"], req["steps"], req.get("seed"))
    out = write_audio(audio, req["out"])
    res = {"out": out, "seconds": round(len(audio) / SR, 2), "took": round(time.time() - t, 1)}
    if req.get("words"):
        res["words"], res["heard"] = word_timings(out, req["text"].split())
    return res


def job_script(engine, req):
    """Voice each script line separately and join them with the line's pause."""
    import numpy as np

    data = json.load(open(req["script"]))
    lines = [(l["text"], float(l.get("pause", req["pause"]))) for l in data["lines"]]
    t = time.time()
    chunks = [np.zeros(int(LEAD_IN * SR), dtype=np.float32)]
    for i, (text, pause) in enumerate(lines, 1):
        lt = time.time()
        chunks.append(engine.speak(text, req["voice"], req["steps"], req.get("seed")))
        if i < len(lines):
            chunks.append(np.zeros(int(pause * SR), dtype=np.float32))
        log(f"  line {i}/{len(lines)} in {time.time() - lt:.1f}s: {text[:60]}")
    audio = np.concatenate(chunks)
    out = write_audio(audio, req["out"])
    res = {"out": out, "seconds": round(len(audio) / SR, 2), "took": round(time.time() - t, 1),
           "lines": len(lines)}
    if req.get("words_out"):
        words = [w for text, _ in lines for w in text.split()]
        timed, heard = word_timings(out, words)
        json.dump({"words": timed, "heard": heard}, open(req["words_out"], "w"), indent=1)
        res["words_out"] = os.path.abspath(req["words_out"])
        res["estimated_words"] = sum(1 for w in timed if w.get("estimated"))
    return res


JOBS = {"say": job_say, "script": job_script}


# ---------------------------------------------------------------- server

def serve():
    engine = Engine()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _reply(self, code, body):
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            self._reply(200, {"ok": True, "pid": os.getpid()})

        def do_POST(self):
            req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.path == "/stop":
                self._reply(200, {"ok": True})
                threading.Thread(target=server.shutdown).start()
                return
            try:
                self._reply(200, JOBS[req["job"]](engine, req))
            except SystemExit as e:
                self._reply(400, {"error": str(e)})
            except Exception as e:  # report to the client instead of killing the server
                self._reply(500, {"error": f"{type(e).__name__}: {e}"})

    # Single-threaded on purpose: MLX streams belong to the thread that loaded the model.
    server = HTTPServer(("127.0.0.1", PORT), Handler)
    log(f"voiceclip: serving on 127.0.0.1:{PORT} (pid {os.getpid()})")
    server.serve_forever()


def server_call(path, req=None, timeout=3600):
    url = f"http://127.0.0.1:{PORT}{path}"
    try:
        if req is None:
            return json.load(urllib.request.urlopen(url, timeout=1))
        body = json.dumps(req).encode()
        r = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        return json.load(urllib.request.urlopen(r, timeout=timeout))
    except urllib.error.HTTPError as e:
        sys.exit(json.load(e).get("error", str(e)))
    except (urllib.error.URLError, ConnectionError, TimeoutError):
        return None


def run_job(req):
    if server_call("/") is not None:
        res = server_call("/job", req)
        if res is None:
            sys.exit("voiceclip: the server stopped during the job; check its log")
    else:
        log("voiceclip: no server running, loading the model here (start one with `voiceclip serve`)")
        res = JOBS[req["job"]](Engine(), req)
    print(json.dumps(res, indent=1))


# ---------------------------------------------------------------- voices

def add_voice(name, clip, max_seconds):
    os.makedirs(VOICES, exist_ok=True)
    out = os.path.join(VOICES, f"{name}.wav")
    subprocess.check_call(["ffmpeg", "-v", "error", "-y", "-i", clip, "-t", str(max_seconds),
                           "-ac", "1", "-ar", "48000", out])
    print(out)


def list_voices():
    if not os.path.isdir(VOICES):
        return print(f"no voices yet ({VOICES})")
    import soundfile as sf

    for f in sorted(os.listdir(VOICES)):
        if f.endswith(".wav"):
            print(f"{f[:-4]:24} {sf.info(os.path.join(VOICES, f)).duration:5.1f}s")


def main():
    p = argparse.ArgumentParser(prog="voiceclip", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)

    def gen_args(sp):
        sp.add_argument("--voice", default=os.environ.get("VOICECLIP_DEFAULT_VOICE", "nipun"))
        sp.add_argument("--steps", type=int, default=5, help="diffusion steps; 10 is slower, slightly finer")
        sp.add_argument("--seed", type=int, help="fix the take so it can be reproduced")

    s = sub.add_parser("say", help="voice one piece of text")
    s.add_argument("text")
    s.add_argument("-o", "--out", required=True)
    s.add_argument("--words", action="store_true", help="include word timings in the output")
    gen_args(s)

    s = sub.add_parser("script", help="voice a script.json line by line")
    s.add_argument("script")
    s.add_argument("-o", "--out", required=True)
    s.add_argument("--words", dest="words_out", help="write word timings to this JSON file")
    s.add_argument("--pause", type=float, default=0.3, help="pause after a line without its own")
    gen_args(s)

    sub.add_parser("serve", help="keep the model loaded")
    sub.add_parser("stop", help="stop the running server")
    sub.add_parser("voices", help="list voices")
    s = sub.add_parser("add-voice", help="add a reference clip as a voice")
    s.add_argument("name")
    s.add_argument("clip")
    s.add_argument("--max-seconds", type=float, default=20)

    a = p.parse_args()
    if a.cmd == "serve":
        if server_call("/") is not None:
            sys.exit(f"a server is already running on port {PORT}")
        serve()
    elif a.cmd == "stop":
        print("stopped" if server_call("/stop", {}) is not None else "no server running")
    elif a.cmd == "voices":
        list_voices()
    elif a.cmd == "add-voice":
        add_voice(a.name, a.clip, a.max_seconds)
    elif a.cmd == "say":
        voice_path(a.voice)
        run_job({"job": "say", "text": a.text, "out": os.path.abspath(a.out), "voice": a.voice,
                 "steps": a.steps, "seed": a.seed, "words": a.words})
    elif a.cmd == "script":
        voice_path(a.voice)
        run_job({"job": "script", "script": os.path.abspath(a.script), "out": os.path.abspath(a.out),
                 "voice": a.voice, "steps": a.steps, "seed": a.seed, "pause": a.pause,
                 "words_out": os.path.abspath(a.words_out) if a.words_out else None})


if __name__ == "__main__":
    main()
