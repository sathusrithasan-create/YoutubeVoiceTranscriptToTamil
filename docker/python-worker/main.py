"""
Tamil Voice AI - Companion Python FastAPI Worker
Provides Demucs vocal separation, DeepFilterNet noise reduction, Silero VAD,
Faster-Whisper Large V3 transcription, and Gemini Tamil translation APIs.
"""
import os
import tempfile
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from audio_pipeline import (
    detect_speech_silero_vad,
    extract_wav_ffmpeg,
    separate_vocals_demucs,
    transcribe_faster_whisper,
)

load_dotenv()

app = FastAPI(
    title="Tamil Voice AI — Python Audio & Whisper Worker",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("APP_URL", "http://localhost:3000")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

WORK_DIR = Path(os.getenv("WORKER_TEMP_DIR", tempfile.gettempdir())) / "tamil_voice_ai_worker"
WORK_DIR.mkdir(parents=True, exist_ok=True)


class SeparateRequest(BaseModel):
    file_id: str
    remove_background_music: bool = True
    reduce_noise: bool = True


class TranscribeRequest(BaseModel):
    file_id: str
    use_cleaned: bool = True
    model_size: str = "large-v3"


import importlib.util
import shutil
from fastapi.responses import FileResponse


@app.get("/health")
def health_check() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "tamil-voice-ai-python-worker",
        "whisper_model": os.getenv("WHISPER_MODEL", "large-v3"),
        "ffmpeg_available": bool(shutil.which("ffmpeg")),
        "demucs_available": bool(shutil.which("demucs") or importlib.util.find_spec("demucs")),
        "deepfilternet_available": bool(shutil.which("deepFilter") or importlib.util.find_spec("df")),
        "faster_whisper_available": bool(importlib.util.find_spec("faster_whisper")),
        "silero_vad_available": bool(importlib.util.find_spec("torch")),
    }


@app.post("/api/upload")
async def upload_media(file: UploadFile = File(...)) -> Dict[str, Any]:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename")
    ext = Path(file.filename).suffix.lower()
    allowed = {".mp4", ".mkv", ".mov", ".avi", ".mp3", ".wav", ".m4a", ".webm", ".ogg", ".flac"}
    if ext not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported extension: {ext}")

    file_id = str(uuid.uuid4())
    dest = WORK_DIR / f"{file_id}{ext}"
    content = await file.read()
    dest.write_bytes(content)

    return {"file_id": file_id, "filename": Path(file.filename).name, "size_bytes": len(content)}


@app.post("/api/audio/separate")
def api_separate(req: SeparateRequest) -> Dict[str, Any]:
    matches = list(WORK_DIR.glob(f"{req.file_id}.*"))
    if not matches:
        raise HTTPException(status_code=404, detail="Uploaded media not found")

    src = matches[0]
    original_wav = WORK_DIR / f"{req.file_id}_original.wav"
    cleaned_wav = WORK_DIR / f"{req.file_id}_cleaned.wav"

    extract_wav_ffmpeg(src, original_wav)
    engine = separate_vocals_demucs(
        original_wav,
        cleaned_wav,
        remove_music=req.remove_background_music,
        reduce_noise=req.reduce_noise,
    )
    speech_segments = detect_speech_silero_vad(cleaned_wav)
    detected_speech_sec = sum(max(0.0, s["end"] - s["start"]) for s in speech_segments)

    return {
        "file_id": req.file_id,
        "engine": engine,
        "detected_speech_duration": round(detected_speech_sec, 2),
        "speech_windows": speech_segments,
        "cleaned_download_url": f"/api/audio/{req.file_id}/cleaned",
    }


@app.get("/api/audio/{file_id}/cleaned")
def api_download_cleaned(file_id: str) -> FileResponse:
    safe_id = Path(file_id).name
    cleaned_wav = (WORK_DIR / f"{safe_id}_cleaned.wav").resolve()
    if not str(cleaned_wav).startswith(str(WORK_DIR.resolve())) or not cleaned_wav.exists():
        raise HTTPException(status_code=404, detail="Cleaned WAV file not found")
    return FileResponse(str(cleaned_wav), media_type="audio/wav", filename=f"{safe_id}_cleaned.wav")


@app.post("/api/transcribe")
def api_transcribe(req: TranscribeRequest) -> Dict[str, Any]:
    wav_path = WORK_DIR / f"{req.file_id}_{'cleaned' if req.use_cleaned else 'original'}.wav"
    if not wav_path.exists():
        raise HTTPException(status_code=404, detail="Prepared WAV file not found. Run /api/audio/separate first.")

    result = transcribe_faster_whisper(wav_path, model_size=req.model_size)
    return result


@app.websocket("/ws/live")
async def websocket_live(ws: WebSocket) -> None:
    await ws.accept()
    try:
        while True:
            payload = await ws.receive_json()
            msg_type = payload.get("type")
            if msg_type == "ping":
                await ws.send_json({"type": "pong"})
            elif msg_type == "stop":
                await ws.send_json({"type": "status", "status": "stopped"})
                break
    except WebSocketDisconnect:
        return
