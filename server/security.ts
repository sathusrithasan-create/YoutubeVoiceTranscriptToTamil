import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';

export const ALLOWED_MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.mov',
  '.avi',
  '.mp3',
  '.wav',
  '.m4a',
  '.webm',
  '.ogg',
  '.flac',
]);

export const ALLOWED_SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt']);

export const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  ...ALLOWED_MEDIA_EXTENSIONS,
  ...ALLOWED_SUBTITLE_EXTENSIONS,
]);

/**
 * Strips path traversal sequences and unsafe characters from uploaded filenames.
 */
export function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName || 'upload');
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[^a-zA-Z0-9._\-\u0B80-\u0BFF ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '');
  return cleaned.slice(0, 140) || 'media_file';
}

/**
 * Verifies a resolved path stays strictly inside the allowed base directory.
 */
export function isPathConfined(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
}

/**
 * Rejects private, loopback, and link-local IP addresses and non-HTTP(S) schemes
 * to protect outbound server fetches (such as optional worker health checks).
 */
export function isSafeExternalHttpUrl(rawUrl: string, allowLocalhost = false): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (!allowLocalhost && (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0')) {
    return false;
  }

  // Block cloud metadata & link-local ranges always
  if (host === '169.254.169.254' || host.startsWith('169.254.') || host === 'metadata.google.internal') {
    return false;
  }

  if (!allowLocalhost) {
    if (
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Simple in-memory sliding window rate limiter for API endpoints.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;

  constructor(windowMs: number, maxRequests: number) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
  }

  check(key: string, now = Date.now()): { allowed: boolean; remaining: number; retryAfterMs: number } {
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? now;
      this.hits.set(key, recent);
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(1000, oldest + this.windowMs - now),
      };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return {
      allowed: true,
      remaining: this.maxRequests - recent.length,
      retryAfterMs: 0,
    };
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const ip = req.ip || req.socket.remoteAddress || 'local';
      const result = this.check(ip);
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      if (!result.allowed) {
        res.status(429).json({
          error: {
            code: 'RATE_LIMITED',
            en: 'Too many requests. Please wait a moment and try again.',
            ta: 'அதிகப்படியான கோரிக்கைகள் அனுப்பப்பட்டுள்ளன. சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.',
            recoverable: true,
          },
        });
        return;
      }
      next();
    };
  }
}
