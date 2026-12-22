# Tamil Voice AI — Universal YouTube to Tamil Text Converter

**Any Language. One Tamil Translation.**

Tamil Voice AI is a full-stack, multilingual speech-to-Tamil transcription, background-music-reduction, and 6-pass AI verification platform. It converts authorized video/audio uploads, imported SRT/VTT transcripts, and live speech streams into complete, unshortened Tamil text while preserving technical terms, numbers, names, dates, and timestamps.

## Core Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4 (Light & Dark themes), Lucide Icons, Noto Sans Tamil + Plus Jakarta Sans + JetBrains Mono, HTML5 Canvas Waveform Player, Browser IndexedDB offline cache.
- **Primary Server (`server.ts`)**: Node.js 22 + Express + WebSocket (`/ws/live`) + SQLite (`node:sqlite`, 10 normalized tables) + FFmpeg/FFprobe vocal isolation & overlapping chunking + `@google/genai` server-side SDK (`gemini-3.5-transcribe`, `gemini-helium`, `gemini-3.5-transcribe-live`).
- **Companion Python Worker (`/docker/python-worker`)**: Optional FastAPI worker integrating Demucs (`htdemucs`), DeepFilterNet, Silero VAD, and Faster-Whisper Large V3 for dedicated CPU/GPU stem separation.
- **Exports**: UTF-8 TXT, SRT, VTT, JSON, Verification Report JSON, DOCX (`docx` with Noto Sans Tamil), and PDF (`pdfkit` with embedded `NotoSansTamil-Regular.ttf` & `NotoSansTamil-Bold.ttf`).

## Documented REST & WebSocket Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/video/validate` | Allowlist-checked YouTube URL validation & official oEmbed preview metadata |
| `POST` | `/api/upload` | Validated video/audio/subtitle upload with FFprobe stream verification |
| `POST` | `/api/audio/extract` | Extract normalized 16kHz mono WAV via FFmpeg |
| `POST` | `/api/audio/separate` | Vocal-band isolation, FFT noise attenuation & speech activity measurement |
| `POST` | `/api/transcribe` | Gemini audio transcription with multilingual detection |
| `POST` | `/api/translate` | Complete 1-to-1 Tamil translation via Gemini Interactions API |
| `POST` | `/api/verify` | Generate 6-pass verification & speech coverage report |
| `POST` | `/api/jobs` | Queue asynchronous long-video / subtitle translation job |
| `GET` | `/api/jobs/:job_id` | Poll live job progress, pass number & chunk checkpoints |
| `POST` | `/api/jobs/:job_id/{pause,resume,cancel}` | Control active background jobs |
| `GET/PATCH/DELETE` | `/api/history`, `/api/history/:id` | List, inspect, rename, edit Tamil segments, and delete records |
| `GET` | `/api/export/:id` | Download TXT, PDF, DOCX, SRT, VTT, JSON, or Verification Report |
| `GET` | `/api/media/:id/{original,cleaned}` | Stream or download original & cleaned audio tracks |
| `WS` | `/ws/live` | Real-time 16kHz PCM audio capture to live Tamil subtitles |

## Localhost Installation (Linux / macOS)

```bash
# Prerequisites: Node.js >= 22, FFmpeg, Noto Sans Tamil font (for PDF export)
cp .env.example .env
# Add your GEMINI_API_KEY in .env (kept strictly server-side)
npm install
npm run dev
# Open http://localhost:3000
```

## Windows Installation Instructions

1. Install **Node.js 22 LTS** from https://nodejs.org.
2. Install **FFmpeg** via winget: `winget install Gyan.FFmpeg` (restart PowerShell afterward).
3. Copy `.env.example` to `.env` and set `GEMINI_API_KEY=...`.
4. Run `npm install` followed by `npm run dev`.
5. *(Optional Python Demucs / Whisper Worker)*:
   ```powershell
   cd docker/python-worker
   python -m venv .venv
   .\.venv\Scripts\activate
   pip install -r requirements.txt
   uvicorn main:app --host 0.0.0.0 --port 8000
   ```

## Docker & Cloud Run Deployment

```bash
# Local Docker Compose (Web + Python Worker)
GEMINI_API_KEY="your_key" docker compose up --build

# Google Cloud Run (Single Container Web + FFmpeg + SQLite)
gcloud run deploy tamil-voice-ai --source . --port 3000 --set-env-vars GEMINI_API_KEY="your_key"
```

## Automated Tests

```bash
npm test
```

## Privacy & YouTube Policy Compliance

- API keys stay exclusively in server environment variables (`GEMINI_API_KEY`).
- Embedded YouTube previews use `youtube-nocookie.com` official embeds; direct unauthorized audio scraping from YouTube is intentionally not performed. Users process authorized local files, authorized SRT/VTT captions, or authorized live microphone/tab audio streams.
