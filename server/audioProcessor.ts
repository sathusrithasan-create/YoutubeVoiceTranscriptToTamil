import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AudioQuality } from '../src/types';

const execFileAsync = promisify(execFile);

const FFMPEG_BIN = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
const FFPROBE_BIN = fs.existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : 'ffprobe';

let cachedFfmpegCaps: { checkedAt: number; ffmpeg: boolean; ffprobe: boolean } | null = null;
let cachedLocalDemucs: { checkedAt: number; available: boolean } | null = null;
const CAP_CACHE_TTL_MS = 60_000;

export interface MediaProbeResult {
  duration: number;
  hasAudio: boolean;
  sampleRate: number;
  channels: number;
  codec: string;
}

export interface AudioChunkInfo {
  index: number;
  startSec: number;
  endSec: number;
  originalChunkPath: string;
  cleanedChunkPath: string;
}

export async function checkFfmpegCapabilities(forceRefresh = false): Promise<{ ffmpeg: boolean; ffprobe: boolean }> {
  const now = Date.now();
  if (!forceRefresh && cachedFfmpegCaps && now - cachedFfmpegCaps.checkedAt < CAP_CACHE_TTL_MS) {
    return { ffmpeg: cachedFfmpegCaps.ffmpeg, ffprobe: cachedFfmpegCaps.ffprobe };
  }
  const check = async (bin: string) => {
    try {
      await execFileAsync(bin, ['-version'], { timeout: 4000 });
      return true;
    } catch {
      return false;
    }
  };
  const [ffmpeg, ffprobe] = await Promise.all([check(FFMPEG_BIN), check(FFPROBE_BIN)]);
  cachedFfmpegCaps = { checkedAt: now, ffmpeg, ffprobe };
  return { ffmpeg, ffprobe };
}

export async function checkLocalDemucsAvailable(forceRefresh = false): Promise<boolean> {
  const now = Date.now();
  if (!forceRefresh && cachedLocalDemucs && now - cachedLocalDemucs.checkedAt < CAP_CACHE_TTL_MS) {
    return cachedLocalDemucs.available;
  }
  try {
    await execFileAsync('demucs', ['--help'], { timeout: 3000 });
    cachedLocalDemucs = { checkedAt: now, available: true };
    return true;
  } catch {
    cachedLocalDemucs = { checkedAt: now, available: false };
    return false;
  }
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').slice(0, 24);
}

export interface ComputeEnvironment {
  cpuCount: number;
  freeMemMb: number;
  totalMemMb: number;
  hasGpuWorker: boolean;
  label: string;
}

export function detectComputeEnvironment(hasGpuWorker = false): ComputeEnvironment {
  const cpuCount = Math.max(1, os.cpus().length);
  const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const label = hasGpuWorker
    ? `GPU Worker (CUDA) + ${cpuCount} CPU cores`
    : `CPU (${cpuCount} cores · ${freeMemMb} MB free RAM)`;
  return { cpuCount, freeMemMb, totalMemMb, hasGpuWorker, label };
}

/**
 * Slices a specific time window from a 16kHz WAV file for Pass 5 unclear/missed segment reprocessing.
 */
export async function sliceAudioWindow(
  inputWavPath: string,
  startSec: number,
  endSec: number,
  outputWavPath: string,
): Promise<void> {
  const safeStart = Math.max(0, Number(startSec.toFixed(2)));
  const dur = Math.max(1, Number((endSec - safeStart).toFixed(2)));
  await execFileAsync(
    FFMPEG_BIN,
    ['-y', '-ss', String(safeStart), '-t', String(dur), '-i', inputWavPath, '-c', 'copy', outputWavPath],
    { timeout: 30000 },
  );
}

/**
 * Probes any video/audio file via ffprobe (safe execFile argument array, no shell).
 */
export async function probeMedia(filePath: string): Promise<MediaProbeResult> {
  const { stdout } = await execFileAsync(
    FFPROBE_BIN,
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=codec_type,codec_name,sample_rate,channels',
      '-of',
      'json',
      filePath,
    ],
    { timeout: 25000 },
  );

  const parsed = JSON.parse(stdout || '{}') as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      sample_rate?: string;
      channels?: number;
    }>;
  };

  const audioStream = (parsed.streams ?? []).find((s) => s.codec_type === 'audio');
  const duration = Number(parsed.format?.duration ?? 0);

  return {
    duration: Number.isFinite(duration) && duration > 0 ? Number(duration.toFixed(2)) : 0,
    hasAudio: Boolean(audioStream),
    sampleRate: audioStream?.sample_rate ? Number(audioStream.sample_rate) : 16000,
    channels: audioStream?.channels ? Number(audioStream.channels) : 1,
    codec: audioStream?.codec_name ?? 'unknown',
  };
}

/**
 * Extracts original audio as 16kHz mono 16-bit PCM WAV for faithful Pass 1 verification & playback.
 */
export async function extractOriginalAudio(inputPath: string, outputWavPath: string): Promise<void> {
  await execFileAsync(
    FFMPEG_BIN,
    [
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-acodec',
      'pcm_s16le',
      '-ar',
      '16000',
      '-ac',
      '1',
      outputWavPath,
    ],
    { timeout: 120000 },
  );
}

/**
 * Performs real FFmpeg multi-stage vocal isolation, background music attenuation, and noise reduction.
 * Preserves quiet speech using speechnorm + gentle vocal-band compression instead of destructive noise gates.
 */
export async function separateVocalsAndReduceNoise(
  inputPath: string,
  outputCleanedWavPath: string,
  options: {
    removeBackgroundMusic: boolean;
    reduceNoise: boolean;
    quality: AudioQuality;
    pythonWorkerUrl?: string;
    cacheDir?: string;
  },
): Promise<{ engineLabel: string; detectedSpeechDuration: number; cacheHit?: boolean; gpuAccelerated?: boolean }> {
  // Secure content-hash disk cache so repeated runs on identical audio never re-run Demucs/FFmpeg
  let cacheWavPath: string | null = null;
  let cacheMetaPath: string | null = null;
  if (options.cacheDir) {
    try {
      fs.mkdirSync(options.cacheDir, { recursive: true });
      const fileHash = computeFileSha256(inputPath);
      const cacheKey = `${fileHash}_m${options.removeBackgroundMusic ? 1 : 0}_n${options.reduceNoise ? 1 : 0}_${options.quality}`;
      cacheWavPath = path.join(options.cacheDir, `${cacheKey}.wav`);
      cacheMetaPath = path.join(options.cacheDir, `${cacheKey}.json`);
      if (fs.existsSync(cacheWavPath) && fs.existsSync(cacheMetaPath)) {
        const meta = JSON.parse(fs.readFileSync(cacheMetaPath, 'utf-8')) as {
          engineLabel: string;
          detectedSpeechDuration: number;
          gpuAccelerated?: boolean;
        };
        fs.copyFileSync(cacheWavPath, outputCleanedWavPath);
        return {
          engineLabel: `${meta.engineLabel} (Cached)`,
          detectedSpeechDuration: meta.detectedSpeechDuration,
          cacheHit: true,
          gpuAccelerated: meta.gpuAccelerated,
        };
      }
    } catch {
      // ignore cache read failures and compute fresh
    }
  }

  let result: { engineLabel: string; detectedSpeechDuration: number; gpuAccelerated?: boolean } | null = null;

  // Optional: If user configured a companion Python Demucs/DeepFilterNet worker (with GPU support), delegate cleanly
  const workerBase = (options.pythonWorkerUrl || '').trim().replace(/\/$/, '');
  if (workerBase && (options.removeBackgroundMusic || options.reduceNoise)) {
    try {
      const healthCtrl = new AbortController();
      const timer = setTimeout(() => healthCtrl.abort(), 1500);
      const health = await fetch(`${workerBase}/health`, { signal: healthCtrl.signal });
      clearTimeout(timer);
      if (health.ok) {
        const healthData = (await health.json().catch(() => ({}))) as { cuda_available?: boolean };
        const form = new FormData();
        const bytes = fs.readFileSync(inputPath);
        form.append('file', new Blob([bytes], { type: 'audio/wav' }), path.basename(inputPath));
        const upRes = await fetch(`${workerBase}/api/upload`, { method: 'POST', body: form });
        if (upRes.ok) {
          const { file_id } = (await upRes.json()) as { file_id: string };
          const sepRes = await fetch(`${workerBase}/api/audio/separate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              file_id,
              remove_background_music: options.removeBackgroundMusic,
              reduce_noise: options.reduceNoise,
            }),
          });
          if (sepRes.ok) {
            const sepData = (await sepRes.json()) as {
              engine?: string;
              detected_speech_duration?: number;
            };
            // Download the ACTUAL Demucs/DeepFilterNet separated WAV file from the Python worker
            const dlRes = await fetch(`${workerBase}/api/audio/${encodeURIComponent(file_id)}/cleaned`);
            if (dlRes.ok) {
              const cleanedBuf = Buffer.from(await dlRes.arrayBuffer());
              if (cleanedBuf.length > 44) {
                fs.writeFileSync(outputCleanedWavPath, cleanedBuf);
                result = {
                  engineLabel: sepData.engine || 'Python Demucs / DeepFilterNet Worker',
                  detectedSpeechDuration:
                    sepData.detected_speech_duration && sepData.detected_speech_duration > 0
                      ? sepData.detected_speech_duration
                      : await detectSpeechDuration(outputCleanedWavPath),
                  gpuAccelerated: Boolean(healthData.cuda_available),
                };
              }
            }
          }
        }
      }
    } catch {
      // Gracefully fall back to local FFmpeg DSP if optional Python worker is offline
    }
  }

  if (!result) {
    result = await runLocalFfmpegSeparation(inputPath, outputCleanedWavPath, options);
  }

  // Save into secure audio cache for future reuse
  if (cacheWavPath && cacheMetaPath && fs.existsSync(outputCleanedWavPath)) {
    try {
      fs.copyFileSync(outputCleanedWavPath, cacheWavPath);
      fs.writeFileSync(cacheMetaPath, JSON.stringify(result), 'utf-8');
    } catch {
      // non-fatal cache write failure
    }
  }

  return { ...result, cacheHit: false };
}

async function runLocalFfmpegSeparation(
  inputPath: string,
  outputCleanedWavPath: string,
  options: {
    removeBackgroundMusic: boolean;
    reduceNoise: boolean;
    quality: AudioQuality;
  },
): Promise<{ engineLabel: string; detectedSpeechDuration: number }> {
  const filters: string[] = [];

  // Preserve human vocal spectrum (85Hz - 7.8kHz) while stripping sub-bass music thump and cymbal hiss
  if (options.removeBackgroundMusic) {
    filters.push('highpass=f=85');
    filters.push('lowpass=f=7800');
    // Subtle vocal formant presence boost around 2.6kHz and attenuation of typical low-mid instrumental rumble
    filters.push('equalizer=f=220:width_type=h:width=180:g=-3.5');
    filters.push('equalizer=f=2600:width_type=h:width=1600:g=3.0');
  }

  if (options.reduceNoise) {
    const nrDb = options.quality === 'studio' ? 16 : options.quality === 'balanced' ? 12 : 9;
    // Adaptive FFT denoiser preserving speech transients
    filters.push(`afftdn=nr=${nrDb}:nf=-26:tn=1`);
  }

  // Always preserve quiet speakers with gentle speech normalization (never aggressive noise gate)
  filters.push('speechnorm=e=6.25:r=0.0001:l=1');
  filters.push('acompressor=threshold=-22dB:ratio=2.4:attack=15:release=180');

  const filterGraph = filters.join(',');

  await execFileAsync(
    FFMPEG_BIN,
    [
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-af',
      filterGraph,
      '-acodec',
      'pcm_s16le',
      '-ar',
      '16000',
      '-ac',
      '1',
      outputCleanedWavPath,
    ],
    { timeout: 180000 },
  );

  // Measure real speech activity duration via FFmpeg silencedetect (VAD approximation)
  const detectedSpeechDuration = await detectSpeechDuration(outputCleanedWavPath);

  const labels: string[] = ['FFmpeg DSP'];
  if (options.removeBackgroundMusic) labels.push('Vocal-Band Isolation');
  if (options.reduceNoise) labels.push('FFT Noise Reduction');
  labels.push('SpeechNorm VAD');

  return {
    engineLabel: labels.join(' + '),
    detectedSpeechDuration,
  };
}

/**
 * Runs FFmpeg silencedetect on the cleaned 16kHz WAV to compute non-silent speech duration honestly.
 */
export async function detectSpeechDuration(wavPath: string): Promise<number> {
  try {
    const probe = await probeMedia(wavPath);
    if (probe.duration <= 0) return 0;

    const { stderr } = await execFileAsync(
      FFMPEG_BIN,
      ['-i', wavPath, '-af', 'silencedetect=noise=-34dB:d=0.6', '-f', 'null', '-'],
      { timeout: 60000 },
    );

    let silenceTotal = 0;
    const regex = /silence_duration:\s*([0-9.]+)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(stderr)) !== null) {
      const dur = Number(match[1]);
      if (Number.isFinite(dur)) silenceTotal += dur;
    }

    const speech = Math.max(0, probe.duration - silenceTotal);
    return Number(speech.toFixed(2));
  } catch {
    return 0;
  }
}

/**
 * Computes real normalized amplitude peaks directly from a 16-bit PCM WAV file for waveform visualization.
 */
export function computeWavWaveformPeaks(wavPath: string, bucketCount = 72): number[] {
  if (!fs.existsSync(wavPath)) return [];
  const buffer = fs.readFileSync(wavPath);
  // Skip standard 44-byte RIFF header
  const dataOffset = 44;
  if (buffer.length <= dataOffset + 2) return [];

  const totalSamples = Math.floor((buffer.length - dataOffset) / 2);
  const samplesPerBucket = Math.max(1, Math.floor(totalSamples / bucketCount));
  const peaks: number[] = [];

  for (let b = 0; b < bucketCount; b++) {
    const startSample = b * samplesPerBucket;
    const endSample = Math.min(totalSamples, startSample + samplesPerBucket);
    let maxAmp = 0;
    // Stride samples for fast computation on long audio files
    const step = Math.max(1, Math.floor((endSample - startSample) / 120));
    for (let s = startSample; s < endSample; s += step) {
      const sample = Math.abs(buffer.readInt16LE(dataOffset + s * 2)) / 32768;
      if (sample > maxAmp) maxAmp = sample;
    }
    peaks.push(Number(Math.max(0.05, Math.min(1, maxAmp)).toFixed(3)));
  }

  return peaks;
}

/**
 * Slices long audio into overlapping WAV chunks (e.g., 60s chunks with 5s overlap)
 * so long videos are processed reliably without boundary word loss.
 */
export async function createOverlappingAudioChunks(params: {
  originalWavPath: string;
  cleanedWavPath: string;
  totalDuration: number;
  chunkDurationSec: number;
  overlapSec: number;
  workDir: string;
}): Promise<AudioChunkInfo[]> {
  const { originalWavPath, cleanedWavPath, totalDuration, workDir } = params;
  const chunkLen = Math.max(20, Math.min(180, params.chunkDurationSec));
  const overlap = Math.max(0, Math.min(15, params.overlapSec));

  // If audio fits in a single chunk, avoid redundant slicing
  if (totalDuration <= chunkLen + overlap) {
    return [
      {
        index: 0,
        startSec: 0,
        endSec: totalDuration,
        originalChunkPath: originalWavPath,
        cleanedChunkPath: cleanedWavPath,
      },
    ];
  }

  const plan: Array<{ idx: number; start: number; end: number; dur: number; origOut: string; cleanOut: string }> = [];
  const step = Math.max(10, chunkLen - overlap);
  let start = 0;
  let idx = 0;

  while (start < totalDuration) {
    const end = Math.min(totalDuration, start + chunkLen);
    const dur = Math.max(1, end - start);
    plan.push({
      idx,
      start,
      end,
      dur,
      origOut: path.join(workDir, `chunk_${idx}_orig.wav`),
      cleanOut: path.join(workDir, `chunk_${idx}_clean.wav`),
    });
    if (end >= totalDuration) break;
    start += step;
    idx++;
  }

  // Slice overlapping chunks in parallel batches of 4 for fast multi-core FFmpeg I/O
  const chunks: AudioChunkInfo[] = new Array(plan.length);
  for (let i = 0; i < plan.length; i += 4) {
    const batch = plan.slice(i, i + 4);
    await Promise.all(
      batch.map(async (item) => {
        await Promise.all([
          execFileAsync(
            FFMPEG_BIN,
            ['-y', '-ss', String(item.start), '-t', String(item.dur), '-i', originalWavPath, '-c', 'copy', item.origOut],
            { timeout: 60000 },
          ),
          execFileAsync(
            FFMPEG_BIN,
            ['-y', '-ss', String(item.start), '-t', String(item.dur), '-i', cleanedWavPath, '-c', 'copy', item.cleanOut],
            { timeout: 60000 },
          ),
        ]);
        chunks[item.idx] = {
          index: item.idx,
          startSec: Number(item.start.toFixed(2)),
          endSec: Number(item.end.toFixed(2)),
          originalChunkPath: item.origOut,
          cleanedChunkPath: item.cleanOut,
        };
      }),
    );
  }

  return chunks;
}
