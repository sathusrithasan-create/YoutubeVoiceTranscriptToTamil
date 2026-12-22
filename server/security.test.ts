import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  isPathConfined,
  isSafeExternalHttpUrl,
  sanitizeFilename,
  SlidingWindowRateLimiter,
} from './security';

test('sanitizeFilename strips traversal sequences and unsafe characters while keeping Tamil Unicode', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('தமிழ் விரிவுரை 01.mp4'), 'தமிழ்_விரிவுரை_01.mp4');
  assert.equal(sanitizeFilename('..hidden.wav'), 'hidden.wav');
});

test('isPathConfined blocks directory traversal outside upload root', () => {
  const base = path.resolve('./data/uploads');
  assert.equal(isPathConfined(path.join(base, 'sample.wav'), base), true);
  assert.equal(isPathConfined(path.join(base, '../tamil_voice_ai.sqlite'), base), false);
  assert.equal(isPathConfined('/etc/passwd', base), false);
});

test('isSafeExternalHttpUrl blocks cloud metadata and private networks when localhost is disallowed', () => {
  assert.equal(isSafeExternalHttpUrl('https://api.example.com/health'), true);
  assert.equal(isSafeExternalHttpUrl('http://169.254.169.254/latest/meta-data', true), false);
  assert.equal(isSafeExternalHttpUrl('http://127.0.0.1:8000', false), false);
  assert.equal(isSafeExternalHttpUrl('http://localhost:8000', true), true);
  assert.equal(isSafeExternalHttpUrl('file:///etc/passwd', true), false);
});

test('SlidingWindowRateLimiter enforces request ceilings accurately', () => {
  const limiter = new SlidingWindowRateLimiter(10_000, 2);
  assert.equal(limiter.check('client-1', 1000).allowed, true);
  assert.equal(limiter.check('client-1', 2000).allowed, true);
  const blocked = limiter.check('client-1', 3000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  // After window expires
  assert.equal(limiter.check('client-1', 12000).allowed, true);
});
