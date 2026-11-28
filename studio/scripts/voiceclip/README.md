# voiceclip

`voiceclip` clones a voice from a short reference clip and voices text or a whole `script.json` locally, on Apple Silicon. It runs VoxCPM2 (Apache-2.0, code and weights) through MLX with 8-bit weights. Reference clips are encoded once and reused for every line.

## Speed

Measured on an M4 with 24 GB of memory, while other work was running:

| Job | VoiceStudio (VoxCPM2, PyTorch on MPS) | voiceclip (warm server) |
|---|---|---|
| One 5 s line | 25 to 90 s | 5 to 11 s |
| 44 s reel script, 10 lines | about 5 to 15 min | 72 s, plus about 50 s for word timings |
| Model load | each sidecar start | about 10 s, once per server |

Reasons for the speed-up:
- **MLX instead of PyTorch on MPS.**
- **8-bit language model weights.** About 2.5 times faster than full precision.
- **5 diffusion steps instead of 10.**
- **Cached reference encoding.**
- **A warm server,** so the model loads once instead of per request.

4-bit weights were no faster than 8-bit, so voiceclip uses 8-bit.

## Use

```bash
voiceclip serve                                   # keep the model loaded (optional)
voiceclip say "Yank your seat belt and it locks." -o line.mp3 --words
voiceclip script path/to/script.json -o vo.mp3 --words words.json --seed 7
voiceclip voices
voiceclip add-voice nipun-new my-clip.wav --max-seconds 20
voiceclip stop
```

Without a server, each command loads the model itself, which adds about 10 to 15 s.

Output details:
- **Format:** `.wav` output is written as generated. `.mp3` and other formats are normalised to -16 LUFS.
- **`script` command:** voices each line separately, trims its edges and joins the lines with each line's `pause` (default 0.3 s) after a 0.15 s lead-in.
- **Word timings:** `--words` uses the local Whisper model. The timings are mapped back to the script's own spelling, and words Whisper merged (such as "seatbelt") are split back into the script's words.

Options:
- `--seed`: makes a take reproducible.
- `--steps 10`: slightly finer audio, at about 30% more time.

## Setup

`voiceclip` reads `~/.config/voiceclip/env`:

```
VOICECLIP_PYTHON=<python with mlx-audio, mlx-whisper and soundfile>
VOICECLIP_MODEL=<local VoxCPM2 directory>
VOICECLIP_VOICES=<directory of <name>.wav reference clips>
VOICECLIP_DEFAULT_VOICE=nipun
HF_HUB_CACHE=<Hugging Face cache that holds the Whisper model>
```

`HF_HUB_OFFLINE=1` is set by default, so the tool never downloads anything.

The model directory is the `openbmb/VoxCPM2` snapshot with two changes:
1. `audiovae.pth` is converted to `audio_vae.safetensors`, with every key prefixed `audio_vae.`. This lets MLX load it without PyTorch.
2. `tokenizer_config.json` uses `LlamaTokenizerFast` instead of the repository's custom tokenizer class. That class only splits Chinese characters; for English the output is the same, and no downloaded code runs.

## Reference clips

- Use 15 to 20 s of clean speech in the delivery you want, cut at a pause.
- Longer references sound no better and slow every line.
- Clone only voices you have the right to use.

## What VoiceStudio offers, and why VoxCPM2

VoiceStudio wraps several open models.

| Engine | Cloning | Licence | On this Mac |
|---|---|---|---|
| VoxCPM2 (openbmb) | Yes, 48 kHz | Apache-2.0 | Chosen; MLX port in mlx-audio |
| Qwen3-TTS (Base for cloning, VoiceDesign for designed voices) | Base only | Apache-2.0 | MLX; Base weights not downloaded |
| Chatterbox and Chatterbox Turbo (Resemble) | Yes | MIT | MLX; not downloaded |
| PocketTTS (Kyutai) | Yes, CPU real time | CC-BY-4.0 weights | Not downloaded |
| CosyVoice 3, dots.tts, MOSS-TTS, Confucius4 | Yes | Apache-2.0 | Large, CUDA-oriented |
| OmniVoice (k2-fsa) | Yes | CC-BY-NC | Not for the channel |
| IndexTTS2 | Yes | bilibili licence | Needs a separate licence |
