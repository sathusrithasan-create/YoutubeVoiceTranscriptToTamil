import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import type {
  AudioQuality,
  DiagnosticItem,
  DiagnosticsReport,
  EducationalModeConfig,
  EducationalSubject,
  LiveSubtitleEntry,
  ProcessingMethodId,
  ProcessingMode,
  TamilStyle,
  TranscriptSegment,
  TranslationRecord,
  UserSettings,
} from './src/types.ts';
import { BILINGUAL_ERRORS } from './src/i18n/translations.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  buildAvailableProcessingMethods,
  buildVerificationReport,
  EDUCATIONAL_SUBJECTS,
  validateYouTubeUrl,
} from './src/utils/transcriptUtils.ts';
import {
  checkFfmpegCapabilities,
  checkLocalDemucsAvailable,
  detectComputeEnvironment,
  extractOriginalAudio,
  probeMedia,
  separateVocalsAndReduceNoise,
  sliceAudioWindow,
} from './server/audioProcessor.ts';
import {
  cleanupExpiredMediaFiles,
  DEFAULT_SETTINGS,
  deleteTranslationRecord,
  getAudioFilePath,
  getDashboardStats,
  getOrCreateUser,
  getTranslationRecord,
  getUserSettings,
  listTranslationHistory,
  saveTranslationRecord,
  saveUserSettings,
  updateSegmentFull,
  updateSegmentTamilText,
  updateTranslationTitle,
} from './server/db.ts';
import { exportTranslationArtifact, hasMathPdfFont, hasNotoTamilPdfFont } from './server/exporters.ts';
import {
  isGeminiConfigured,
  mapGeminiError,
  retrySingleSegmentWithGemini,
  transcribeAndTranslateLiveChunk,
  transcribeAudioChunk,
  translateSegmentsToTamil,
  verifyGeminiAuth,
} from './server/geminiPipeline.ts';
import {
  cancelJob,
  getLiveJob,
  pauseJob,
  resumeJob,
  startTranslationJob,
  subscribeToJobEvents,
} from './server/jobRunner.ts';
import { attachLiveTranslationWebSocket } from './server/liveBridge.ts';
import {
  ALLOWED_SUBTITLE_EXTENSIONS,
  ALLOWED_UPLOAD_EXTENSIONS,
  isPathConfined,
  isSafeExternalHttpUrl,
  sanitizeFilename,
  SlidingWindowRateLimiter,
} from './server/security.ts';

const IS_VERCEL = process.env['VERCEL'] === '1';
const PORT = Number(process.env['PORT'] || 3000);
const UPLOAD_DIR = path.resolve(
  process.env['UPLOAD_DIR'] || (IS_VERCEL ? '/tmp/tamil-voice-uploads' : './data/uploads'),
);
const MAX_UPLOAD_MB = Math.max(10, Number(process.env['MAX_UPLOAD_MB'] || 250));

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Periodic retention cleanup every hour (only on long-lived servers, never on serverless invocations)
if (!IS_VERCEL) {
  setInterval(() => {
    cleanupExpiredMediaFiles(UPLOAD_DIR);
  }, 3600 * 1000).unref();
}

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const clean = sanitizeFilename(file.originalname);
    const ext = path.extname(clean).toLowerCase();
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      cb(new Error('UNSUPPORTED_FORMAT'));
      return;
    }
    cb(null, true);
  },
});

const liveChunkUpload = multer({
  storage: uploadStorage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.webm').toLowerCase();
    const allowed = new Set(['.webm', '.wav', '.ogg', '.mp4', '.m4a', '.mp3']);
    if (!allowed.has(ext)) {
      cb(new Error('UNSUPPORTED_FORMAT'));
      return;
    }
    cb(null, true);
  },
});

// Track uploaded file IDs safely per user so API callers reference IDs, never raw paths
const uploadedFiles = new Map<
  string,
  {
    userId: number;
    filePath: string;
    originalFilename: string;
    ext: string;
    sizeBytes: number;
    isSubtitle: boolean;
  }
>();

const apiRateLimiter = new SlidingWindowRateLimiter(60_000, 600);
const aiMutationLimiter = new SlidingWindowRateLimiter(60_000, 30);

function parseProcessingMode(raw: unknown, fallback: ProcessingMode = 'smart'): ProcessingMode {
  if (raw === 'fast' || raw === 'smart' || raw === 'maximum_accuracy') {
    return raw;
  }
  return fallback;
}

function parseEducationalMode(raw: unknown): EducationalModeConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as { enabled?: unknown; subject?: unknown };
  if (!obj.enabled) return undefined;
  const subj = typeof obj.subject === 'string' ? obj.subject : 'physics';
  const validSubject: EducationalSubject =
    subj in EDUCATIONAL_SUBJECTS ? (subj as EducationalSubject) : 'physics';
  return { enabled: true, subject: validSubject };
}

async function resolveCurrentUser(req: AuthRequest) {
  const uid = req.user!.uid;
  const email = req.user!.email ?? '';
  const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
  return getOrCreateUser(uid, email, name);
}

async function checkPythonWorkerStatus(workerUrlOverride?: string): Promise<{
  configured: boolean;
  reachable: boolean;
  url: string;
  demucsAvailable: boolean;
  deepFilterAvailable: boolean;
  whisperAvailable: boolean;
}> {
  const workerUrl = (workerUrlOverride ?? process.env['PYTHON_WORKER_URL'] ?? '').trim();
  let workerReachable = false;
  let demucsAvailable = false;
  let deepFilterAvailable = false;
  let whisperAvailable = false;

  if (workerUrl && isSafeExternalHttpUrl(workerUrl, true)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const resp = await fetch(`${workerUrl.replace(/\/$/, '')}/health`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        workerReachable = true;
        const data = (await resp.json().catch(() => ({}))) as {
          demucs_available?: boolean;
          deepfilternet_available?: boolean;
          faster_whisper_available?: boolean;
        };
        demucsAvailable = Boolean(data.demucs_available);
        deepFilterAvailable = Boolean(data.deepfilternet_available);
        whisperAvailable = Boolean(data.faster_whisper_available);
      }
    } catch {
      workerReachable = false;
    }
  }
  return {
    configured: Boolean(workerUrl),
    reachable: workerReachable,
    url: workerUrl,
    demucsAvailable,
    deepFilterAvailable,
    whisperAvailable,
  };
}

export function createApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  // Safe CORS headers for preview iframe, localhost, Cloud Run, and Vercel deployments
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigin = process.env['APP_URL']?.trim();
    if (
      origin &&
      (origin === allowedOrigin ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:') ||
        origin.endsWith('.run.app') ||
        origin.endsWith('.vercel.app'))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));

  const generalLimiterMiddleware = apiRateLimiter.middleware();
  app.use('/api', (req, res, next) => {
    if (
      req.method === 'GET' &&
      (req.path === '/health' || /^\/jobs\/[^/]+(\/stream)?$/.test(req.path))
    ) {
      next();
      return;
    }
    generalLimiterMiddleware(req, res, next);
  });

  // 0. GET /api/health — Lightweight health check (no eager DB probe)
  app.get('/api/health', async (_req, res) => {
    const ff = await checkFfmpegCapabilities();
    res.status(200).json({
      status: 'ok',
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      gemini_configured: isGeminiConfigured(),
      ffmpeg_available: ff.ffmpeg,
    });
  });

  // 0b. GET /api/diagnostics — Authenticated live diagnostics across audio & AI services
  app.get('/api/diagnostics', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const settings = await getUserSettings(user.id);
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

      const [ff, localDemucs, worker, geminiAuth] = await Promise.all([
        checkFfmpegCapabilities(),
        checkLocalDemucsAvailable(),
        checkPythonWorkerStatus(settings.python_worker_url),
        verifyGeminiAuth(forceRefresh),
      ]);

      const demucsConnected = localDemucs || (worker.reachable && worker.demucsAvailable);
      const notoTamil = hasNotoTamilPdfFont();
      const dejavuMath = hasMathPdfFont();

      const items: DiagnosticItem[] = [
        {
          id: 'backend_server',
          label: 'Backend Server',
          label_ta: 'பின்புல சேவையகம்',
          status: 'Connected',
          detail: IS_VERCEL
            ? 'Serverless API runtime active on Vercel'
            : `Express + WebSocket server running on port ${PORT} (uptime ${Math.round(process.uptime())}s)`,
        },
        {
          id: 'gemini_api',
          label: 'Gemini API',
          label_ta: 'Gemini API',
          status: !geminiAuth.configured
            ? 'Configuration Required'
            : geminiAuth.ok
              ? 'Connected'
              : 'Failed',
          detail: geminiAuth.detail,
        },
        {
          id: 'youtube_url_analysis',
          label: 'YouTube URL Analysis',
          label_ta: 'YouTube URL பகுப்பாய்வு',
          status: !geminiAuth.configured
            ? 'Configuration Required'
            : geminiAuth.ok
              ? 'Connected'
              : 'Failed',
          detail: geminiAuth.ok
            ? 'Method 1 ready via official Gemini Video API (distinguishes speech from music on public YouTube URLs)'
            : 'Requires verified Gemini API connection; Methods 2–4 remain available as fallbacks',
        },
        {
          id: 'ffmpeg',
          label: 'FFmpeg',
          label_ta: 'FFmpeg ஆடியோ இயந்திரம்',
          status: ff.ffmpeg && ff.ffprobe ? 'Connected' : 'Unavailable',
          detail:
            ff.ffmpeg && ff.ffprobe
              ? 'FFmpeg & FFprobe binaries verified (16kHz PCM extraction, vocal-band DSP, chunking)'
              : 'FFmpeg/FFprobe binary not found in runtime PATH',
        },
        {
          id: 'demucs',
          label: 'Demucs (Neural Stem Separation)',
          label_ta: 'Demucs (குரல்/இசை பிரிப்பு)',
          status: demucsConnected
            ? 'Connected'
            : worker.configured && !worker.reachable
              ? 'Failed'
              : 'Configuration Required',
          detail: localDemucs
            ? 'Local Demucs CLI detected'
            : worker.reachable && worker.demucsAvailable
              ? `Connected via Python FastAPI Worker (${worker.url})`
              : worker.configured && !worker.reachable
                ? `Configured Python worker (${worker.url}) is unreachable — falling back to FFmpeg Vocal-Band DSP`
                : 'Not installed in Node container. Configure external Python FastAPI worker URL in Settings (FFmpeg Vocal-Band DSP active locally).',
        },
        {
          id: 'noise_reduction',
          label: 'Noise Reduction',
          label_ta: 'இரைச்சல் குறைப்பு',
          status:
            (worker.reachable && worker.deepFilterAvailable) || ff.ffmpeg
              ? 'Connected'
              : 'Unavailable',
          detail:
            worker.reachable && worker.deepFilterAvailable
              ? 'DeepFilterNet active via Python FastAPI worker + FFmpeg SpeechNorm'
              : ff.ffmpeg
                ? 'FFmpeg Adaptive FFT Denoise (afftdn) + SpeechNorm active locally (preserves quiet speech)'
                : 'FFmpeg unavailable for local noise reduction',
        },
        {
          id: 'speech_recognition',
          label: 'Speech Recognition',
          label_ta: 'பேச்சு அறிதல் (STT)',
          status: !geminiAuth.configured
            ? 'Configuration Required'
            : geminiAuth.ok
              ? 'Connected'
              : 'Failed',
          detail: geminiAuth.ok
            ? worker.reachable && worker.whisperAvailable
              ? 'Gemini 3.5 Transcribe + Gemini Helium + Faster-Whisper Python worker ready'
              : 'Gemini 3.5 Transcribe & Gemini Helium multilingual STT ready'
            : 'Requires valid server GEMINI_API_KEY',
        },
        {
          id: 'export_services',
          label: 'Export Services',
          label_ta: 'ஏற்றுமதி சேவைகள் (PDF/DOCX/SRT)',
          status: notoTamil && dejavuMath ? 'Connected' : 'Configuration Required',
          detail:
            notoTamil && dejavuMath
              ? 'PDF (Noto Sans Tamil + DejaVu Sans Math/Greek), DOCX, TXT, SRT, VTT, JSON verified'
              : `TXT/SRT/VTT/DOCX ready; PDF fonts: Tamil=${notoTamil ? 'OK' : 'Missing'}, Math=${dejavuMath ? 'OK' : 'Missing'}`,
        },
      ];

      const overallHealthy = items.every(
        (item) => item.status === 'Connected' || item.id === 'demucs',
      );
      const report: DiagnosticsReport = {
        checked_at: new Date().toISOString(),
        overall_status: overallHealthy ? 'healthy' : 'degraded',
        items,
      };
      res.json(report);
    } catch (error: unknown) {
      console.error('Diagnostics failed:', error);
      res.status(500).json({ error: 'Unable to load diagnostics right now.' });
    }
  });

  // 1. System capabilities
  app.get('/api/system/capabilities', async (_req, res) => {
    const [ff, localDemucs, worker] = await Promise.all([
      checkFfmpegCapabilities(),
      checkLocalDemucsAvailable(),
      checkPythonWorkerStatus(),
    ]);
    const computeEnv = detectComputeEnvironment(false);

    res.json({
      ffmpeg_available: ff.ffmpeg,
      ffprobe_available: ff.ffprobe,
      demucs_available: localDemucs || (worker.reachable && worker.demucsAvailable),
      sqlite_active: false,
      gemini_configured: isGeminiConfigured(),
      python_worker_configured: worker.configured,
      python_worker_reachable: worker.reachable,
      noto_tamil_pdf_font: hasNotoTamilPdfFont(),
      max_upload_mb: MAX_UPLOAD_MB,
      compute_mode: computeEnv.label,
      cpu_count: computeEnv.cpuCount,
    });
  });

  // 2. Dashboard statistics (authenticated & user-scoped)
  app.get('/api/dashboard/stats', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const stats = await getDashboardStats(user.id);
      res.json(stats);
    } catch (error: unknown) {
      console.error('Failed to fetch dashboard stats:', error);
      res.status(500).json({ error: 'Failed to load dashboard statistics.' });
    }
  });

  // 3. POST /api/video/validate — Strict YouTube URL allowlist + official oEmbed lookup
  app.post('/api/video/validate', async (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const check = validateYouTubeUrl(url);
    if (!check.valid || !check.videoId || !check.canonicalUrl) {
      res.status(400).json({
        valid: false,
        error: {
          ...BILINGUAL_ERRORS.INVALID_YOUTUBE_URL,
          detail: check.reason,
        },
      });
      return;
    }

    const worker = await checkPythonWorkerStatus();
    const geminiReady = isGeminiConfigured();

    const buildMusicRemovalInfo = () => ({
      available_for_youtube_direct: false,
      available_for_tab_capture: true,
      available_for_local_upload: true,
      engine: worker.reachable
        ? 'Demucs + DeepFilterNet + FFmpeg'
        : 'FFmpeg Vocal-Band DSP + FFT Denoise',
      note_en:
        'Method 1 (Direct Gemini YouTube Analysis) distinguishes human speech from background music during video analysis, but does not extract or physically remove raw audio stems. For physical background music removal & A/B audio preview, use Method 3 (Browser Tab Capture) or Method 4 (Local Upload).',
      note_ta:
        'முறை 1 (Gemini நேரடி YouTube பகுப்பாய்வு) பின்னணி இசையிலிருந்து மனிதப் பேச்சை வேறுபடுத்தி மொழிபெயர்க்கும்; ஆனால் மூல ஆடியோ இசை நீக்கம் நடைபெறாது. நேரடி இசை நீக்கத்திற்கு முறை 3 (உலாவித் தாவல் பதிவு) அல்லது முறை 4 (கோப்புப் பதிவேற்றம்) பயன்படுத்தவும்.',
    });

    try {
      const oembedEndpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
        check.canonicalUrl,
      )}&format=json`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const oembedRes = await fetch(oembedEndpoint, { signal: controller.signal });
      clearTimeout(timer);

      if (!oembedRes.ok) {
        res.status(404).json({
          valid: false,
          error: BILINGUAL_ERRORS.YOUTUBE_UNAVAILABLE,
        });
        return;
      }

      const meta = (await oembedRes.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };

      const methodPlan = buildAvailableProcessingMethods({
        geminiConfigured: geminiReady,
        youtubePubliclyReachable: true,
        pythonWorkerReachable: worker.reachable,
      });

      res.json({
        valid: true,
        video_id: check.videoId,
        canonical_url: check.canonicalUrl,
        embed_url: check.embedUrl,
        title: meta.title || `YouTube Video (${check.videoId})`,
        author: meta.author_name || 'YouTube Creator',
        thumbnail_url: meta.thumbnail_url || null,
        direct_gemini_supported: methodPlan.recommended_method === 'method_1_gemini_youtube',
        recommended_method: methodPlan.recommended_method,
        available_methods: methodPlan.methods,
        background_music_removal_info: buildMusicRemovalInfo(),
        access_notice: geminiReady
          ? {
              en: 'Ready for direct processing via Method 1 (Official Gemini YouTube URL Analysis). Click "Analyze with Gemini" to detect the spoken language, transcribe every sentence with timestamps, and translate the full video into Tamil — or choose an alternative authorized method below.',
              ta: 'முறை 1 (அதிகாரப்பூர்வ Gemini YouTube பகுப்பாய்வு) மூலம் நேரடியாகச் செயலாக்கத் தயாராக உள்ளது. "Analyze with Gemini" என்பதை அழுத்தி முழு வீடியோவையும் தமிழில் மாற்றவும், அல்லது கீழே உள்ள மாற்று முறைகளைத் தேர்ந்தெடுக்கவும்.',
            }
          : {
              en: 'YouTube preview loaded. Server GEMINI_API_KEY is required for Method 1 direct analysis; you can also import authorized SRT/VTT captions or upload local media once configured.',
              ta: 'YouTube முன்னோட்டம் ஏற்றப்பட்டது. முறை 1 நேரடிப் பகுப்பாய்விற்கு சேவையக GEMINI_API_KEY தேவை.',
            },
      });
    } catch {
      const methodPlan = buildAvailableProcessingMethods({
        geminiConfigured: geminiReady,
        youtubePubliclyReachable: geminiReady,
        pythonWorkerReachable: worker.reachable,
      });

      res.json({
        valid: true,
        video_id: check.videoId,
        canonical_url: check.canonicalUrl,
        embed_url: check.embedUrl,
        title: `YouTube Video (${check.videoId})`,
        author: 'YouTube',
        thumbnail_url: null,
        direct_gemini_supported: methodPlan.recommended_method === 'method_1_gemini_youtube',
        recommended_method: methodPlan.recommended_method,
        available_methods: methodPlan.methods,
        background_music_removal_info: buildMusicRemovalInfo(),
        access_notice: geminiReady
          ? {
              en: 'YouTube URL format verified. You can run Method 1 (Official Gemini YouTube URL Analysis) directly, or fall back to Method 2 (Import Captions), Method 3 (Browser Tab Audio Capture), or Method 4 (Local Upload).',
              ta: 'YouTube இணைப்பு சரிபார்க்கப்பட்டது. முறை 1 (Gemini நேரடி பகுப்பாய்வு) அல்லது மாற்று முறைகள் 2–4 ஐப் பயன்படுத்தலாம்.',
            }
          : {
              en: 'URL format verified for official embedded playback. Configure GEMINI_API_KEY on the server to enable direct Gemini YouTube analysis.',
              ta: 'YouTube இணைப்பு சரிபார்க்கப்பட்டது. நேரடி Gemini பகுப்பாய்விற்கு சேவையகத்தில் GEMINI_API_KEY அமைக்கவும்.',
            },
      });
    }
  });

  // 4. POST /api/upload — Validated media & subtitle upload (authenticated)
  app.post('/api/upload', requireAuth, aiMutationLimiter.middleware(), (req: AuthRequest, res) => {
    upload.single('file')(req, res, async (err) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: BILINGUAL_ERRORS.FILE_TOO_LARGE });
          return;
        }
        res.status(400).json({ error: BILINGUAL_ERRORS.UNSUPPORTED_FORMAT });
        return;
      }

      if (!req.file) {
        res.status(400).json({
          error: {
            code: 'NO_FILE',
            en: 'Please attach a valid video, audio, or subtitle file.',
            ta: 'சரியான வீடியோ, ஆடியோ அல்லது வசனக் கோப்பைத் தேர்ந்தெடுக்கவும்.',
          },
        });
        return;
      }

      const filePath = req.file.path;
      if (!isPathConfined(filePath, UPLOAD_DIR)) {
        res.status(400).json({ error: BILINGUAL_ERRORS.UNSUPPORTED_FORMAT });
        return;
      }

      try {
        const user = await resolveCurrentUser(req);
        const cleanName = sanitizeFilename(req.file.originalname);
        const ext = path.extname(cleanName).toLowerCase();
        const isSubtitle = ALLOWED_SUBTITLE_EXTENSIONS.has(ext);
        const fileId = `file-${crypto.randomUUID().slice(0, 12)}`;

        let probeInfo: { duration: number; hasAudio: boolean; codec: string; sampleRate: number } | null = null;
        if (!isSubtitle) {
          try {
            const p = await probeMedia(filePath);
            if (!p.hasAudio) {
              fs.unlinkSync(filePath);
              res.status(422).json({ error: BILINGUAL_ERRORS.MISSING_AUDIO_TRACK });
              return;
            }
            probeInfo = {
              duration: p.duration,
              hasAudio: p.hasAudio,
              codec: p.codec,
              sampleRate: p.sampleRate,
            };
          } catch {
            fs.unlinkSync(filePath);
            res.status(422).json({ error: BILINGUAL_ERRORS.AUDIO_PROCESSING_FAILED });
            return;
          }
        }

        uploadedFiles.set(fileId, {
          userId: user.id,
          filePath,
          originalFilename: cleanName,
          ext,
          sizeBytes: req.file.size,
          isSubtitle,
        });

        res.json({
          file_id: fileId,
          filename: cleanName,
          size_bytes: req.file.size,
          is_subtitle: isSubtitle,
          source_type: isSubtitle
            ? 'subtitle_import'
            : ['.mp3', '.wav', '.m4a', '.ogg', '.flac'].includes(ext)
              ? 'audio_upload'
              : 'video_upload',
          media_info: probeInfo,
        });
      } catch (error) {
        console.error('Upload error:', error);
        res.status(500).json({ error: BILINGUAL_ERRORS.AUDIO_PROCESSING_FAILED });
      }
    });
  });

  // 5. POST /api/audio/extract — Standalone FFmpeg extraction endpoint
  app.post('/api/audio/extract', requireAuth, aiMutationLimiter.middleware(), async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const fileId = String(req.body?.file_id || '');
      const entry = uploadedFiles.get(fileId);
      if (!entry || entry.userId !== user.id || entry.isSubtitle) {
        res.status(404).json({ error: BILINGUAL_ERRORS.MISSING_AUDIO_TRACK });
        return;
      }
      const outPath = path.join(UPLOAD_DIR, `${fileId}_extracted.wav`);
      await extractOriginalAudio(entry.filePath, outPath);
      const probe = await probeMedia(outPath);
      res.json({
        file_id: fileId,
        extracted_ready: true,
        duration_seconds: probe.duration,
        sample_rate: 16000,
        channels: 1,
      });
    } catch {
      res.status(500).json({ error: BILINGUAL_ERRORS.AUDIO_PROCESSING_FAILED });
    }
  });

  // 6. POST /api/audio/separate — Standalone vocal isolation & noise reduction endpoint
  app.post('/api/audio/separate', requireAuth, aiMutationLimiter.middleware(), async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const fileId = String(req.body?.file_id || '');
      const entry = uploadedFiles.get(fileId);
      if (!entry || entry.userId !== user.id || entry.isSubtitle) {
        res.status(404).json({ error: BILINGUAL_ERRORS.MISSING_AUDIO_TRACK });
        return;
      }
      const outPath = path.join(UPLOAD_DIR, `${fileId}_separated.wav`);
      const settings = await getUserSettings(user.id);
      const result = await separateVocalsAndReduceNoise(entry.filePath, outPath, {
        removeBackgroundMusic: req.body?.remove_background_music !== false,
        reduceNoise: req.body?.reduce_noise !== false,
        quality: (req.body?.audio_quality as AudioQuality) || 'balanced',
        pythonWorkerUrl: settings.python_worker_url,
        cacheDir: path.join(UPLOAD_DIR, 'audio_cache'),
      });
      res.json({
        file_id: fileId,
        separated_ready: true,
        engine: result.engineLabel,
        detected_speech_duration: result.detectedSpeechDuration,
        cache_hit: result.cacheHit,
      });
    } catch {
      res.status(500).json({ error: BILINGUAL_ERRORS.AUDIO_PROCESSING_FAILED });
    }
  });

  // 7. POST /api/transcribe — Direct transcription endpoint
  app.post('/api/transcribe', requireAuth, aiMutationLimiter.middleware(), async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const fileId = String(req.body?.file_id || '');
      const entry = uploadedFiles.get(fileId);
      if (!entry || entry.userId !== user.id || entry.isSubtitle) {
        res.status(404).json({ error: BILINGUAL_ERRORS.MISSING_AUDIO_TRACK });
        return;
      }
      const wavPath = path.join(UPLOAD_DIR, `${fileId}_tr.wav`);
      await extractOriginalAudio(entry.filePath, wavPath);
      const probe = await probeMedia(wavPath);
      const settings = await getUserSettings(user.id);
      const result = await transcribeAudioChunk({
        wavPath,
        chunkOffsetSec: 0,
        chunkDurationSec: probe.duration,
        speakerIdentification: req.body?.speaker_identification !== false,
        sttModel: settings.stt_model,
        passLabel: 'original',
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: mapGeminiError(err) });
    }
  });

  // 8. POST /api/translate — Direct segment-list Tamil translation endpoint
  app.post('/api/translate', requireAuth, aiMutationLimiter.middleware(), async (req: AuthRequest, res) => {
    const segments = Array.isArray(req.body?.segments) ? req.body.segments : [];
    if (segments.length === 0) {
      res.status(400).json({
        error: {
          code: 'EMPTY_SEGMENTS',
          en: 'Provide at least one transcript segment to translate.',
          ta: 'மொழிபெயர்க்க குறைந்தது ஒரு பேச்சுப் பகுதியையாவது வழங்கவும்.',
        },
      });
      return;
    }
    try {
      const user = await resolveCurrentUser(req);
      const settings = await getUserSettings(user.id);
      const translated = await translateSegmentsToTamil({
        segments,
        tamilStyle: (req.body?.tamil_style as TamilStyle) || settings.tamil_style,
        translationModel: settings.translation_model,
      });
      res.json({ segments: translated });
    } catch (err) {
      res.status(500).json({ error: mapGeminiError(err) });
    }
  });

  // 9. POST /api/verify — Computes & returns a fresh verification report for a translation ID
  app.post('/api/verify', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = String(req.body?.translation_id || '');
      const record = await getTranslationRecord(user.id, id);
      if (!record) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            en: 'Translation record not found.',
            ta: 'மொழிபெயர்ப்பு பதிவு கிடைக்கவில்லை.',
          },
        });
        return;
      }
      const report = buildVerificationReport({
        totalAudioDuration: record.duration_seconds,
        processedAudioDuration: record.duration_seconds,
        detectedSpeechDuration: record.verification_report.detected_speech_duration,
        segments: record.segments,
        duplicateSegmentsRemoved: record.verification_report.duplicate_segments_removed,
        passes: record.verification_report.passes,
      });
      res.json({ verification_report: report });
    } catch (error) {
      console.error('Verification failed:', error);
      res.status(500).json({ error: 'Verification check failed.' });
    }
  });

  // 10. POST /api/jobs — Start a full background translation & multi-pass verification job
  app.post('/api/jobs', requireAuth, aiMutationLimiter.middleware(), async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const body = req.body ?? {};
      const fileId = typeof body.file_id === 'string' ? body.file_id : '';
      const rawUploaded = fileId ? uploadedFiles.get(fileId) : undefined;
      const uploaded = rawUploaded && rawUploaded.userId === user.id ? rawUploaded : undefined;
      const inlineSubtitle = typeof body.subtitle_content === 'string' ? body.subtitle_content : '';
      const youtubeUrl =
        typeof body.youtube_url === 'string'
          ? body.youtube_url.trim()
          : typeof body.source_url === 'string'
            ? body.source_url.trim()
            : '';
      const requestedMethod = typeof body.processing_method === 'string' ? body.processing_method : '';
      const educationalMode = parseEducationalMode(body.educational_mode);
      const settings = await getUserSettings(user.id);
      const processingMode = parseProcessingMode(
        body.processing_mode,
        settings.default_processing_mode || 'smart',
      );

      if (
        requestedMethod === 'method_1_gemini_youtube' ||
        (!uploaded && !inlineSubtitle.trim() && youtubeUrl.length > 0)
      ) {
        const ytCheck = validateYouTubeUrl(youtubeUrl);
        if (!ytCheck.valid || !ytCheck.canonicalUrl || !ytCheck.videoId) {
          res.status(400).json({ error: BILINGUAL_ERRORS.INVALID_YOUTUBE_URL });
          return;
        }

        const job = await startTranslationJob(
          user.id,
          {
            title:
              typeof body.title === 'string' && body.title.trim()
                ? body.title.trim()
                : `YouTube Video (${ytCheck.videoId})`,
            sourceType: 'youtube',
            processingMethod: 'method_1_gemini_youtube',
            processingMode,
            educationalMode,
            sourceUrl: ytCheck.canonicalUrl,
            youtubeId: ytCheck.videoId,
            removeBackgroundMusic: false,
            reduceNoise: false,
            speakerIdentification: body.speaker_identification !== false,
            advancedVerification: body.advanced_verification !== false,
            tamilStyle: (body.tamil_style as TamilStyle) || settings.tamil_style,
            audioQuality: (body.audio_quality as AudioQuality) || settings.audio_quality,
          },
          UPLOAD_DIR,
        );

        res.status(202).json(job);
        return;
      }

      if (!uploaded && !inlineSubtitle.trim()) {
        res.status(400).json({
          error: {
            code: 'MISSING_INPUT',
            en: 'Please enter a valid YouTube URL, upload a video/audio/subtitle file, or paste SRT/VTT text before starting.',
            ta: 'தொடங்குவதற்கு முன் சரியான YouTube இணைப்பு, வீடியோ/ஆடியோ/வசனக் கோப்பு அல்லது SRT/VTT உரையை வழங்கவும்.',
          },
        });
        return;
      }

      const sourceType: TranslationRecord['source_type'] = uploaded
        ? uploaded.isSubtitle
          ? 'subtitle_import'
          : ['.mp3', '.wav', '.m4a', '.ogg', '.flac'].includes(uploaded.ext)
            ? 'audio_upload'
            : 'video_upload'
        : 'subtitle_import';

      const resolvedMethod: ProcessingMethodId =
        sourceType === 'subtitle_import' ? 'method_2_captions' : 'method_4_local_upload';

      const job = await startTranslationJob(
        user.id,
        {
          title:
            typeof body.title === 'string' && body.title.trim()
              ? body.title.trim()
              : uploaded?.originalFilename || 'Imported Transcript',
          sourceType,
          processingMethod: resolvedMethod,
          processingMode,
          educationalMode,
          filePath: uploaded?.filePath,
          originalFilename: uploaded?.originalFilename || 'pasted_subtitles.srt',
          sourceUrl: typeof body.source_url === 'string' ? body.source_url : null,
          youtubeId: typeof body.youtube_id === 'string' ? body.youtube_id : null,
          subtitleContent: inlineSubtitle.trim() ? inlineSubtitle : undefined,
          removeBackgroundMusic: body.remove_background_music !== false,
          reduceNoise: body.reduce_noise !== false,
          speakerIdentification: body.speaker_identification !== false,
          advancedVerification: body.advanced_verification !== false,
          tamilStyle: (body.tamil_style as TamilStyle) || settings.tamil_style,
          audioQuality: (body.audio_quality as AudioQuality) || settings.audio_quality,
        },
        UPLOAD_DIR,
      );

      res.status(202).json(job);
    } catch (error) {
      console.error('Failed to start translation job:', error);
      res.status(500).json({ error: BILINGUAL_ERRORS.TRANSLATION_FAILED });
    }
  });

  // 11. GET /api/jobs/:job_id, SSE stream, cancel, pause, resume
  app.get('/api/jobs/:job_id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const job = await getLiveJob(user.id, String(req.params.job_id));
      if (!job) {
        res.status(404).json({
          error: { code: 'JOB_NOT_FOUND', en: 'Job not found.', ta: 'பணி கிடைக்கவில்லை.' },
        });
        return;
      }
      res.json(job);
    } catch (error) {
      console.error('Failed to fetch job:', error);
      res.status(500).json({ error: 'Failed to load job status.' });
    }
  });

  app.get('/api/jobs/:job_id/stream', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const jobId = String(req.params.job_id);
      const initial = await getLiveJob(user.id, jobId);
      if (!initial) {
        res.status(404).json({
          error: { code: 'JOB_NOT_FOUND', en: 'Job not found.', ta: 'பணி கிடைக்கவில்லை.' },
        });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const sendSnapshot = (snapshot: Awaited<ReturnType<typeof getLiveJob>>) => {
        if (!snapshot || res.writableEnded) return;
        res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
      };

      sendSnapshot(initial);

      if (
        initial.status === 'completed' ||
        initial.status === 'failed' ||
        initial.status === 'cancelled'
      ) {
        res.end();
        return;
      }

      const unsubscribe = subscribeToJobEvents(jobId, (updated) => {
        sendSnapshot(updated);
        if (
          updated.status === 'completed' ||
          updated.status === 'failed' ||
          updated.status === 'cancelled'
        ) {
          clearInterval(keepAlive);
          unsubscribe();
          if (!res.writableEnded) res.end();
        }
      });

      const keepAlive = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, 15_000);

      req.on('close', () => {
        clearInterval(keepAlive);
        unsubscribe();
      });
    } catch (error) {
      console.error('SSE job stream error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Unable to stream job updates.' });
      }
    }
  });

  app.post('/api/jobs/:job_id/cancel', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const job = await cancelJob(user.id, String(req.params.job_id));
      if (!job) {
        res.status(404).json({ error: { code: 'JOB_NOT_FOUND', en: 'Job not found.', ta: 'பணி கிடைக்கவில்லை.' } });
        return;
      }
      res.json(job);
    } catch (error) {
      console.error('Cancel job failed:', error);
      res.status(500).json({ error: 'Failed to cancel job.' });
    }
  });

  app.post('/api/jobs/:job_id/pause', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const job = await pauseJob(user.id, String(req.params.job_id));
      if (!job) {
        res.status(404).json({ error: { code: 'JOB_NOT_FOUND', en: 'Job not found.', ta: 'பணி கிடைக்கவில்லை.' } });
        return;
      }
      res.json(job);
    } catch (error) {
      console.error('Pause job failed:', error);
      res.status(500).json({ error: 'Failed to pause job.' });
    }
  });

  app.post('/api/jobs/:job_id/resume', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const job = await resumeJob(user.id, String(req.params.job_id));
      if (!job) {
        res.status(404).json({ error: { code: 'JOB_NOT_FOUND', en: 'Job not found.', ta: 'பணி கிடைக்கவில்லை.' } });
        return;
      }
      res.json(job);
    } catch (error) {
      console.error('Resume job failed:', error);
      res.status(500).json({ error: 'Failed to resume job.' });
    }
  });

  // 12. History CRUD (strictly scoped per authenticated user)
  app.get('/api/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const items = await listTranslationHistory(user.id);
      res.json({ items });
    } catch (error) {
      console.error('Failed to list history:', error);
      res.status(500).json({ error: 'Failed to load translation history.' });
    }
  });

  app.get('/api/history/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const record = await getTranslationRecord(user.id, String(req.params.id));
      if (!record) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', en: 'Translation not found.', ta: 'மொழிபெயர்ப்பு கிடைக்கவில்லை.' },
        });
        return;
      }
      res.json(record);
    } catch (error) {
      console.error('Failed to load translation record:', error);
      res.status(500).json({ error: 'Failed to load translation record.' });
    }
  });

  app.patch('/api/history/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = String(req.params.id);
      const { title, segment_id, tamil_text } = req.body ?? {};
      let updated = false;

      if (typeof title === 'string' && title.trim()) {
        updated = (await updateTranslationTitle(user.id, id, title.trim())) || updated;
      }
      if (typeof segment_id === 'number' && typeof tamil_text === 'string') {
        updated = (await updateSegmentTamilText(user.id, id, segment_id, tamil_text)) || updated;
      }

      if (!updated) {
        res.status(404).json({
          error: { code: 'UPDATE_FAILED', en: 'Record or segment not found.', ta: 'பதிவு அல்லது பகுதி கிடைக்கவில்லை.' },
        });
        return;
      }

      res.json(await getTranslationRecord(user.id, id));
    } catch (error) {
      console.error('Failed to update translation record:', error);
      res.status(500).json({ error: 'Failed to update translation record.' });
    }
  });

  app.delete('/api/history/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = String(req.params.id);
      const ok = await deleteTranslationRecord(user.id, id);
      if (!ok) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', en: 'Translation not found.', ta: 'மொழிபெயர்ப்பு கிடைக்கவில்லை.' },
        });
        return;
      }
      res.json({ deleted: true, id });
    } catch (error) {
      console.error('Failed to delete translation record:', error);
      res.status(500).json({ error: 'Failed to delete translation record.' });
    }
  });

  // 12b. POST /api/history/:id/segments/:segment_id/retry
  app.post(
    '/api/history/:id/segments/:segment_id/retry',
    requireAuth,
    aiMutationLimiter.middleware(),
    async (req: AuthRequest, res) => {
      const id = String(req.params.id);
      const segmentId = Number(req.params.segment_id);
      if (!Number.isFinite(segmentId) || segmentId < 1) {
        res.status(400).json({
          error: { code: 'INVALID_SEGMENT_ID', en: 'Invalid segment ID.', ta: 'தவறான பகுதி எண்.' },
        });
        return;
      }

      let slicePath: string | null = null;
      try {
        const user = await resolveCurrentUser(req);
        const record = await getTranslationRecord(user.id, id);
        if (!record) {
          res.status(404).json({
            error: { code: 'NOT_FOUND', en: 'Translation not found.', ta: 'மொழிபெயர்ப்பு கிடைக்கவில்லை.' },
          });
          return;
        }

        const segment = record.segments.find((s) => s.segment_id === segmentId);
        if (!segment) {
          res.status(404).json({
            error: { code: 'SEGMENT_NOT_FOUND', en: 'Segment not found.', ta: 'பேச்சுப் பகுதி கிடைக்கவில்லை.' },
          });
          return;
        }

        const originalAudioPath = await getAudioFilePath(user.id, id, 'original');
        if (originalAudioPath && isPathConfined(originalAudioPath, UPLOAD_DIR) && fs.existsSync(originalAudioPath)) {
          const tmpSlice = path.join(UPLOAD_DIR, `retry_${crypto.randomUUID().slice(0, 8)}.wav`);
          const padStart = Math.max(0, segment.start_time - 0.5);
          const padEnd = Math.max(padStart + 1.5, segment.end_time + 0.5);
          await sliceAudioWindow(originalAudioPath, padStart, padEnd, tmpSlice);
          slicePath = tmpSlice;
        }

        const retried = await retrySingleSegmentWithGemini({
          segment,
          tamilStyle: record.tamil_style,
          educationalMode: parseEducationalMode(req.body?.educational_mode),
          audioSliceWavPath: slicePath,
        });

        await updateSegmentFull(user.id, id, segmentId, {
          original_text: retried.original_text,
          tamil_text: retried.tamil_text,
          source_language: retried.source_language,
          verification_status: retried.verification_status,
          notes: retried.notes,
        });

        res.json(await getTranslationRecord(user.id, id));
      } catch (err) {
        res.status(500).json({ error: mapGeminiError(err) });
      } finally {
        if (slicePath && fs.existsSync(slicePath)) {
          try {
            fs.unlinkSync(slicePath);
          } catch {
            // ignore cleanup failure
          }
        }
      }
    },
  );

  // 13. POST /api/live/save — Persist completed live translation session
  app.post('/api/live/save', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const settings = await getUserSettings(user.id);
      const title =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : `Live Tamil Session (${new Date().toLocaleDateString()})`;
      const entries = Array.isArray(req.body?.entries) ? (req.body.entries as LiveSubtitleEntry[]) : [];
      const durationSeconds = Number(req.body?.duration_seconds || 0);

      if (entries.length === 0) {
        res.status(400).json({
          error: {
            code: 'EMPTY_LIVE_SESSION',
            en: 'No captured live subtitle segments to save.',
            ta: 'சேமிப்பதற்கு நேரலை வசனங்கள் எதுவும் இல்லை.',
          },
        });
        return;
      }

      const segments: TranscriptSegment[] = entries.map((e, i) => ({
        segment_id: i + 1,
        start_time: e.timestamp_sec,
        end_time: Math.max(e.end_timestamp_sec, e.timestamp_sec + 1),
        speaker_id: 'Live Speaker',
        source_language: e.source_language || 'Auto-Detected',
        original_text: e.original_text,
        tamil_text: e.tamil_text,
        confidence: null,
        verification_status: e.tamil_text.includes('[தெளிவற்ற பேச்சு]') ? 'unclear_speech' : 'verified',
      }));

      const langs = Array.from(new Set(segments.map((s) => s.source_language)));
      const id = `live-${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();

      const record: TranslationRecord = {
        id,
        title,
        source_type: 'live_capture',
        source_url: null,
        youtube_id: null,
        original_filename: null,
        source_languages: langs,
        primary_language: langs.length > 1 ? `${langs[0]} (Multilingual)` : langs[0] || 'Auto-Detected',
        duration_seconds: Math.max(durationSeconds, segments[segments.length - 1]?.end_time ?? 0),
        status: 'completed',
        created_at: now,
        updated_at: now,
        tamil_style: settings.tamil_style,
        segments,
        verification_report: buildVerificationReport({
          totalAudioDuration: Math.max(durationSeconds, segments[segments.length - 1]?.end_time ?? 0),
          processedAudioDuration: Math.max(durationSeconds, segments[segments.length - 1]?.end_time ?? 0),
          detectedSpeechDuration: segments.reduce((sum, s) => sum + (s.end_time - s.start_time), 0),
          segments,
          duplicateSegmentsRemoved: 0,
          passes: [
            {
              pass_number: 1,
              name: 'Live Audio Stream Capture',
              status: 'completed',
              summary: `Captured ${segments.length} real-time speech segments.`,
              findings: [`Detected languages: ${langs.join(', ')}`],
            },
            {
              pass_number: 5,
              name: 'Live Tamil Translation',
              status: 'completed',
              summary: 'Translated each finalized speech utterance into Tamil in near-real-time.',
              findings: ['Saved to history for editing and export'],
            },
          ],
        }),
        audio_artifacts: {
          has_original_audio: false,
          has_cleaned_audio: false,
          original_waveform: [],
          cleaned_waveform: [],
          noise_reduction_applied: true,
          music_removal_applied: false,
          processing_engine: 'Web Audio API + Gemini Live',
        },
      };

      await saveTranslationRecord(user.id, record);
      res.status(201).json(record);
    } catch (error) {
      console.error('Failed to save live transcript:', error);
      res.status(500).json({ error: 'Failed to save live transcript.' });
    }
  });

  // 13b. POST /api/live/chunk — Sequential browser tab / mic audio chunk processing
  app.post('/api/live/chunk', requireAuth, aiMutationLimiter.middleware(), (req: AuthRequest, res) => {
    liveChunkUpload.single('audio')(req, res, async (err) => {
      if (err || !req.file) {
        res.status(400).json({
          error: {
            code: 'INVALID_AUDIO_CHUNK',
            en: 'Please provide a valid audio chunk (WebM, WAV, OGG, or MP4).',
            ta: 'சரியான ஆடியோ பகுதியை (WebM, WAV, OGG, MP4) வழங்கவும்.',
          },
        });
        return;
      }

      const rawPath = req.file.path;
      const chunkId = crypto.randomUUID().slice(0, 10);
      const wavPath = path.join(UPLOAD_DIR, `live_chunk_${chunkId}.wav`);
      const cleanedPath = path.join(UPLOAD_DIR, `live_chunk_${chunkId}_clean.wav`);
      const startedAt = Date.now();

      try {
        if (!isPathConfined(rawPath, UPLOAD_DIR)) {
          res.status(400).json({ error: BILINGUAL_ERRORS.UNSUPPORTED_FORMAT });
          return;
        }

        const user = await resolveCurrentUser(req);
        const settings = await getUserSettings(user.id).catch(() => ({ ...DEFAULT_SETTINGS }));
        const offsetSec = Math.max(0, Number(req.body?.offset_sec || 0));
        const durationSec = Math.max(1, Number(req.body?.duration_sec || 6));
        const removeMusic = req.body?.remove_background_music === 'true';
        const reduceNoise = req.body?.reduce_noise !== 'false';
        const tamilStyle = (req.body?.tamil_style as TamilStyle) || settings.tamil_style;
        let educationalMode: EducationalModeConfig | undefined;
        if (typeof req.body?.educational_mode === 'string' && req.body.educational_mode.trim()) {
          try {
            educationalMode = parseEducationalMode(JSON.parse(req.body.educational_mode));
          } catch {
            // ignore malformed JSON
          }
        }

        await extractOriginalAudio(rawPath, wavPath);
        let processingWav = wavPath;
        let engineLabel = 'FFmpeg 16kHz PCM + Gemini';

        if (removeMusic || reduceNoise) {
          const sep = await separateVocalsAndReduceNoise(wavPath, cleanedPath, {
            removeBackgroundMusic: removeMusic,
            reduceNoise,
            quality: 'fast',
            pythonWorkerUrl: settings.python_worker_url,
          });
          processingWav = cleanedPath;
          engineLabel = sep.engineLabel;
        }

        const result = await transcribeAndTranslateLiveChunk({
          wavPath: processingWav,
          tamilStyle,
          educationalMode,
        });

        const latencyMs = Date.now() - startedAt;

        if (!result) {
          res.json({
            speech_detected: false,
            entry: null,
            latency_ms: latencyMs,
            engine: engineLabel,
          });
          return;
        }

        const entry: LiveSubtitleEntry = {
          id: `chunk-${chunkId}`,
          timestamp_sec: Number(offsetSec.toFixed(1)),
          end_timestamp_sec: Number((offsetSec + durationSec).toFixed(1)),
          source_language: result.source_language,
          original_text: result.original_text,
          tamil_text: result.tamil_text,
          latency_ms: latencyMs,
          is_final: true,
        };

        res.json({
          speech_detected: true,
          entry,
          latency_ms: latencyMs,
          engine: engineLabel,
        });
      } catch (chunkErr) {
        res.status(500).json({ error: mapGeminiError(chunkErr) });
      } finally {
        for (const p of [rawPath, wavPath, cleanedPath]) {
          if (fs.existsSync(p)) {
            try {
              fs.unlinkSync(p);
            } catch {
              // ignore cleanup errors
            }
          }
        }
      }
    });
  });

  // 14. GET /api/export/:id — Authenticated TXT, PDF, DOCX, SRT, VTT, JSON export
  app.get('/api/export/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const record = await getTranslationRecord(user.id, String(req.params.id));
      if (!record) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', en: 'Translation not found.', ta: 'மொழிபெயர்ப்பு கிடைக்கவில்லை.' },
        });
        return;
      }

      const format = String(req.query.format || 'txt');
      const modeParam = String(req.query.mode || 'bilingual');
      const mode: 'tamil' | 'original' | 'bilingual' =
        modeParam === 'tamil' || modeParam === 'original' ? modeParam : 'bilingual';

      const artifact = await exportTranslationArtifact(record, format, mode);
      const safeTitle = sanitizeFilename(record.title).slice(0, 60) || 'tamil_voice_ai';
      res.setHeader('Content-Type', artifact.contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeTitle}_${mode}.${artifact.extension}"`,
      );
      res.send(artifact.buffer);
    } catch (err) {
      res.status(400).json({
        error: {
          code: 'EXPORT_ERROR',
          en: err instanceof Error ? err.message : 'Export failed.',
          ta: 'கோப்பு ஏற்றுமதி தோல்வியடைந்தது.',
        },
      });
    }
  });

  // 15. GET /api/media/:id/:variant — Authenticated audio stream/download
  app.get('/api/media/:id/:variant', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const variant = req.params.variant === 'cleaned' ? 'cleaned' : 'original';
      const filePath = await getAudioFilePath(user.id, String(req.params.id), variant);
      if (!filePath || !isPathConfined(filePath, UPLOAD_DIR) || !fs.existsSync(filePath)) {
        res.status(404).json({
          error: {
            code: 'AUDIO_NOT_FOUND',
            en: 'Audio file is not stored for this translation (subtitle-only or expired by retention policy).',
            ta: 'இந்த மொழிபெயர்ப்பிற்கான ஆடியோ கோப்பு சேமிக்கப்படவில்லை.',
          },
        });
        return;
      }

      if (req.query.download === '1') {
        res.download(filePath, `${sanitizeFilename(String(req.params.id))}_${variant}.wav`);
        return;
      }

      res.setHeader('Content-Type', 'audio/wav');
      fs.createReadStream(filePath).pipe(res);
    } catch (error) {
      console.error('Failed to stream audio artifact:', error);
      res.status(500).json({ error: 'Unable to load audio artifact.' });
    }
  });

  // 16. Settings GET / PUT (authenticated & user-scoped)
  app.get('/api/settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      res.json(await getUserSettings(user.id));
    } catch (error) {
      console.error('Failed to fetch settings:', error);
      res.status(500).json({ error: 'Failed to load user settings.' });
    }
  });

  app.put('/api/settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const payload = (req.body ?? {}) as Partial<UserSettings>;
      if (payload.python_worker_url && !isSafeExternalHttpUrl(payload.python_worker_url, true)) {
        res.status(400).json({
          error: {
            code: 'INVALID_WORKER_URL',
            en: 'Invalid Python worker URL. Use an http:// or https:// address.',
            ta: 'தவறான Python worker இணைப்பு. http:// அல்லது https:// முகவரியை உள்ளிடவும்.',
          },
        });
        return;
      }
      const saved = await saveUserSettings(user.id, payload);
      res.json(saved);
    } catch (error) {
      console.error('Failed to save settings:', error);
      res.status(500).json({ error: 'Failed to save user settings.' });
    }
  });

  return app;
}

export const app = createApp();
export default app;

async function startStandaloneServer() {
  const isProd = process.env['NODE_ENV'] === 'production' && fs.existsSync(path.resolve('dist/index.html'));
  if (isProd) {
    app.use(express.static(path.resolve('dist')));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  attachLiveTranslationWebSocket(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Tamil Voice AI server running on http://0.0.0.0:${PORT}`);
  });
}

if (!IS_VERCEL) {
  startStandaloneServer().catch((err) => {
    console.error('Failed to start Tamil Voice AI server:', err);
    process.exit(1);
  });
}
