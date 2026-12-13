#!/usr/bin/env python3
"""Aproximación reproducible: fixture sintético existente y copia con tono más grave."""
import json
import math
from pathlib import Path
import struct
import subprocess
import wave

RATE = 16000
HERE = Path(__file__).resolve().parent
SOURCE = Path(__file__).resolve().parents[4] / "apps/web/lib/dictation/__tests__/fixtures/dictado-sintetico.wav"


def read(path):
    with wave.open(str(path)) as audio:
        assert audio.getframerate() == RATE and audio.getnchannels() == 1 and audio.getsampwidth() == 2
        raw = audio.readframes(audio.getnframes())
    return [v / 32768 for (v,) in struct.iter_unpack("<h", raw)]


def rms(samples):
    return math.sqrt(sum(v * v for v in samples) / len(samples))


def save(path, samples):
    with wave.open(str(path), "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(RATE)
        audio.writeframes(b"".join(struct.pack("<h", max(-32768, min(32767, round(v * 32767)))) for v in samples))


def main():
    source_voice = read(SOURCE)
    gap = [0.0] * (5 * RATE)
    main_voice = source_voice[:7 * RATE] + gap + source_voice[7 * RATE:14 * RATE] + gap + source_voice[14 * RATE:]
    # Del segundo 12 al 17 hay texto posterior del mismo dictado; al moverlo a 6 s
    # se oye otra frase por encima. El tono grave simula otro timbre, no otra persona.
    clip = source_voice[12 * RATE:14 * RATE]
    raw = b"".join(struct.pack("<h", round(v * 32767)) for v in clip)
    pitched = subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "1",
         "-i", "pipe:0", "-af", "asetrate=12800,aresample=16000",
         "-f", "s16le", "pipe:1"], input=raw, capture_output=True, check=True,
    ).stdout
    other = [v / 32768 for (v,) in struct.iter_unpack("<h", pitched)]
    offset = 8 * RATE
    reference = rms(source_voice[2 * RATE:10 * RATE])
    save(HERE / "dictado-limpio.wav", main_voice)
    for db in (-6, -12, -20):
        mixed = main_voice.copy()
        gain = reference / rms(other) * 10 ** (db / 20)
        for i, value in enumerate(other):
            if offset + i >= len(mixed):
                break
            mixed[offset + i] = max(-1.0, min(1.0, mixed[offset + i] + value * gain))
        save(HERE / f"dictado-pisado-{db}.wav", mixed)
    (HERE / "manifest.json").write_text(json.dumps({
        "source": "dictado-sintetico.wav existente, texto inventado",
        "approximation": "la interrupción usa segundos 12-14 del fixture, movidos a la primera pausa artificial (8 s) y con tono 20 % más grave; no son dos personas",
        "sample_rate": RATE,
        "offset_sec": 8,
        "levels_db": [-6, -12, -20],
        "reference": "RMS de segundos 2-10 de la voz principal",
    }, ensure_ascii=False, indent=2) + "\n")
    print("Generados 4 WAV sintéticos; aproximación local, sin voces humanas.")


if __name__ == "__main__":
    main()
