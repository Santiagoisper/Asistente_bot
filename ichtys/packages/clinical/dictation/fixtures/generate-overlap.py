#!/usr/bin/env python3
"""Genera audios inventados de voces pisadas. Ejecutar: source ~/.elevenlabs.env; python3 generate-overlap.py."""
import json
import math
import os
from pathlib import Path
import struct
import urllib.request
import wave

RATE = 16000
HERE = Path(__file__).resolve().parent
MAIN_VOICE = os.environ.get("ELEVENLABS_MAIN_VOICE_ID", "EXAVITQu4vr4xnSDxMaL")
OTHER_VOICE = os.environ.get("ELEVENLABS_OTHER_VOICE_ID", "pNInz6obpgDQGcFmaJgB")
MAIN = [
    "Motivo de la visita. Control programado.",
    "Evolución. La persona refiere buen estado general y tolera la medicación.",
    "Plan. Continuar tratamiento y volver en cuatro semanas.",
]
OTHER = "Doctor, me duele la cabeza desde ayer."


def speak(text: str, voice: str) -> list[float]:
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        raise SystemExit("Falta ELEVENLABS_API_KEY; cargar ~/.elevenlabs.env sin imprimirla")
    request = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=pcm_16000",
        data=json.dumps({"text": text, "model_id": "eleven_multilingual_v2"}).encode(),
        headers={"xi-api-key": key, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=90) as response:
        pcm = response.read()
    if len(pcm) % 2:
        raise ValueError("PCM incompleto")
    return [v / 32768 for (v,) in struct.iter_unpack("<h", pcm)]


def rms(samples: list[float]) -> float:
    return math.sqrt(sum(v * v for v in samples) / len(samples))


def save(name: str, samples: list[float]) -> None:
    with wave.open(str(HERE / name), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(b"".join(struct.pack("<h", max(-32768, min(32767, round(v * 32767)))) for v in samples))


def main() -> None:
    parts = [speak(text, MAIN_VOICE) for text in MAIN]
    other = speak(OTHER, OTHER_VOICE)
    # Pausas reales separan tramos. La voz ajena entra en una pausa y pisa el inicio del plan.
    gap = [0.0] * RATE
    clean = parts[0] + gap + parts[1] + gap + parts[2]
    offset = len(parts[0]) + len(gap) + len(parts[1]) + RATE // 2
    save("dictado-limpio.wav", clean)
    for db in (-6, -12, -20):
        mixed = clean.copy()
        gain = rms(parts[1]) / rms(other) * 10 ** (db / 20)
        for i, sample in enumerate(other):
            if offset + i < len(mixed):
                mixed[offset + i] = max(-1.0, min(1.0, mixed[offset + i] + sample * gain))
        save(f"dictado-pisado-{db}.wav", mixed)
    (HERE / "manifest.json").write_text(json.dumps({
        "sample_rate": RATE,
        "main_text": MAIN,
        "other_text": OTHER,
        "main_voice_id": MAIN_VOICE,
        "other_voice_id": OTHER_VOICE,
        "overlap_start_sec": round(offset / RATE, 3),
        "levels_db": [-6, -12, -20],
        "level_reference": "RMS de la segunda frase de dictado vs RMS de la voz ajena",
    }, ensure_ascii=False, indent=2) + "\n")
    print("Generados 4 WAV sintéticos de 16 kHz mono; sin datos reales.")


if __name__ == "__main__":
    main()
