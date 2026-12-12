#!/usr/bin/env python3
"""Mezcla una interrupción sintética sobre voz activa; no representa dos personas reales."""
import json
import math
from pathlib import Path
import struct
import subprocess
import wave

RATE = 16000
HERE = Path(__file__).resolve().parent
SOURCE = Path(__file__).resolve().parents[4] / 'apps/web/lib/dictation/__tests__/fixtures/dictado-sintetico.wav'
OFFSET = 5 * RATE
LEVELS = (-6, -12, -20)


def read(path):
    with wave.open(str(path)) as audio:
        assert (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) == (RATE, 1, 2)
        raw = audio.readframes(audio.getnframes())
    return [v / 32768 for (v,) in struct.iter_unpack('<h', raw)]


def rms(samples):
    return math.sqrt(sum(v * v for v in samples) / len(samples))


def save(path, samples):
    with wave.open(str(path), 'wb') as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(RATE)
        audio.writeframes(b''.join(struct.pack('<h', max(-32768, min(32767, round(v * 32767)))) for v in samples))


def main():
    main_voice = read(SOURCE)
    clip = main_voice[12 * RATE:14 * RATE]
    raw = b''.join(struct.pack('<h', round(v * 32767)) for v in clip)
    pitched = subprocess.run(
        ['ffmpeg', '-v', 'error', '-f', 's16le', '-ar', str(RATE), '-ac', '1',
         '-i', 'pipe:0', '-af', 'asetrate=12800,aresample=16000',
         '-f', 's16le', 'pipe:1'], input=raw, capture_output=True, check=True,
    ).stdout
    other = [v / 32768 for (v,) in struct.iter_unpack('<h', pitched)]
    assert OFFSET + len(other) < len(main_voice)
    primary_window = main_voice[OFFSET:OFFSET + len(other)]
    primary_rms = rms(primary_window)
    other_rms = rms(other)
    assert primary_rms > 0.05 and other_rms > 0.05
    # El tramo principal no tiene silencio: cada ventana de 100 ms contiene voz.
    windows = [rms(primary_window[i:i + RATE // 10]) for i in range(0, len(other), RATE // 10)]
    assert min(windows) > 0.02
    # Una atenuación común evita clipping sin alterar la relación entre pistas.
    loudest_gain = primary_rms / other_rms * 10 ** (LEVELS[0] / 20)
    peak = max(abs(primary_window[i] + other[i] * loudest_gain) for i in range(len(other)))
    common_gain = min(1.0, 0.95 / peak)
    save(HERE / 'dictado-superpuesto-limpio.wav', [v * common_gain for v in main_voice])
    results = []
    for db in LEVELS:
        gain = primary_rms / other_rms * 10 ** (db / 20)
        scaled_other = [v * gain * common_gain for v in other]
        mixed = [v * common_gain for v in main_voice]
        for i, value in enumerate(scaled_other):
            mixed[OFFSET + i] += value
        assert max(abs(v) for v in mixed) <= 1.0
        name = f'dictado-superpuesto-{db}.wav'
        save(HERE / name, mixed)
        measured_db = 20 * math.log10(rms(scaled_other) / (primary_rms * common_gain))
        results.append({'levelDb': db, 'measuredDb': round(measured_db, 3), 'wav': name,
                        'clippedSamples': 0})
    (HERE / 'manifest-superposed.json').write_text(json.dumps({
        'source': 'dictado-sintetico.wav, texto clínico inventado',
        'approximation': 'La interrupción es otra frase del mismo archivo con tono 20 % más grave; no son dos personas.',
        'sampleRate': RATE,
        'overlapStartSec': OFFSET / RATE,
        'overlapEndSec': round((OFFSET + len(other)) / RATE, 3),
        'primaryWindowRms': round(primary_rms * common_gain, 6),
        'commonGain': round(common_gain, 6),
        'primaryMinimum100msRms': round(min(windows) * common_gain, 6),
        'otherRawRms': round(other_rms, 6),
        'levelReference': 'RMS de la interrupción contra RMS de la voz principal en exactamente el mismo intervalo',
        'results': results,
    }, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(results))


if __name__ == '__main__':
    main()
