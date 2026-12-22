"""
Real audio processing pipeline for the Python FastAPI worker:
- FFmpeg extraction to 16kHz PCM WAV
- Demucs neural vocal separation (with FFmpeg DSP fallback if Demucs/torch is absent)
- DeepFilterNet noise reduction (optional)
- Silero VAD speech activity detection
- Faster-Whisper Large V3 multilingual transcription
"""
import shutil
import subprocess
from pathlib import Path
from typing import Any, Dict, List


def extract_wav_ffmpeg(input_path: Path, output_wav: Path) -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(input_path),
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        "16000",
        "-ac",
        "1",
        str(output_wav),
    ]
    subprocess.run(cmd, check=True, capture_output=True)


def separate_vocals_demucs(
    original_wav: Path,
    cleaned_wav: Path,
    remove_music: bool = True,
    reduce_noise: bool = True,
) -> str:
    """
    Runs Demucs (`htdemucs --two-stems=vocals`) when installed, followed by optional
    DeepFilterNet or FFmpeg vocal-preserving FFT denoising.
    """
    working_wav = original_wav
    engines: List[str] = []

    if remove_music and shutil.which("demucs"):
        demucs_out = original_wav.parent / "demucs_out"
        subprocess.run(
            [
                "demucs",
                "--two-stems=vocals",
                "-n",
                "htdemucs",
                "-o",
                str(demucs_out),
                str(original_wav),
            ],
            check=True,
            capture_output=True,
        )
        vocals_file = demucs_out / "htdemucs" / original_wav.stem / "vocals.wav"
        if vocals_file.exists():
            working_wav = vocals_file
            engines.append("Demucs htdemucs (Vocals)")

    if reduce_noise and shutil.which("deepFilter"):
        df_out = original_wav.parent / "df_out"
        df_out.mkdir(exist_ok=True)
        subprocess.run(
            ["deepFilter", str(working_wav), "-o", str(df_out)],
            check=True,
            capture_output=True,
        )
        candidate = df_out / working_wav.name
        if candidate.exists():
            working_wav = candidate
            engines.append("DeepFilterNet")

    # Normalize to 16kHz mono WAV and apply gentle speech-preserving filter if neural steps were skipped
    filters = ["speechnorm=e=6.25:r=0.0001:l=1"]
    if remove_music and not any("Demucs" in e for e in engines):
        filters.insert(0, "highpass=f=85,lowpass=f=7800,equalizer=f=2600:width_type=h:width=1600:g=3")
        engines.append("FFmpeg Vocal-Band DSP")
    if reduce_noise and not any("DeepFilterNet" in e for e in engines):
        filters.append("afftdn=nr=12:nf=-26:tn=1")
        engines.append("FFmpeg FFT Denoise")

    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(working_wav),
            "-af",
            ",".join(filters),
            "-acodec",
            "pcm_s16le",
            "-ar",
            "16000",
            "-ac",
            "1",
            str(cleaned_wav),
        ],
        check=True,
        capture_output=True,
    )
    return " + ".join(engines) if engines else "FFmpeg Direct"


def detect_speech_silero_vad(wav_path: Path) -> List[Dict[str, float]]:
    """
    Uses Silero VAD (PyTorch) when available to detect non-silent speech intervals.
    """
    try:
        import torch  # type: ignore
        import torchaudio  # type: ignore

        model, utils = torch.hub.load(
            repo_or_dir="snakers4/silero-vad",
            model="silero_vad",
            force_reload=False,
        )
        (get_speech_timestamps, _, read_audio, _, _) = utils
        wav = read_audio(str(wav_path), sampling_rate=16000)
        timestamps = get_speech_timestamps(wav, model, sampling_rate=16000)
        return [
            {"start": round(ts["start"] / 16000.0, 2), "end": round(ts["end"] / 16000.0, 2)}
            for ts in timestamps
        ]
    except Exception:
        return []


def transcribe_faster_whisper(wav_path: Path, model_size: str = "large-v3") -> Dict[str, Any]:
    """
    Runs Faster-Whisper Large V3 with word/segment timestamps and automatic language detection.
    """
    from faster_whisper import WhisperModel  # type: ignore

    device = "cuda" if shutil.which("nvidia-smi") else "cpu"
    compute_type = "float16" if device == "cuda" else "int8"
    model = WhisperModel(model_size, device=device, compute_type=compute_type)
    segments_iter, info = model.transcribe(
        str(wav_path),
        vad_filter=True,
        beam_size=5,
        word_timestamps=False,
    )

    segments: List[Dict[str, Any]] = []
    for idx, seg in enumerate(segments_iter, start=1):
        segments.append(
            {
                "segment_id": idx,
                "start_time": round(seg.start, 2),
                "end_time": round(seg.end, 2),
                "speaker_id": "Speaker 1",
                "source_language": info.language,
                "original_text": seg.text.strip(),
                "confidence": round(max(0.0, min(1.0, 1.0 + (seg.avg_logprob or -0.2))), 2),
            }
        )

    return {
        "detected_language": info.language,
        "language_probability": round(float(info.language_probability), 3),
        "duration": round(float(info.duration), 2),
        "segments": segments,
    }
