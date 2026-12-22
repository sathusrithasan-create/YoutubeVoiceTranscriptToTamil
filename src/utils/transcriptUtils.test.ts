import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAvailableProcessingMethods,
  buildEducationalGuidance,
  buildVerificationReport,
  computeAdaptiveConcurrency,
  computeRealtimeThroughput,
  deduplicateOverlappingSegments,
  detectProblematicSegments,
  detectTranscriptTimeGaps,
  formatDurationReadable,
  formatSubtitleTimestamp,
  formatTimestamp,
  formatTranscriptExport,
  isPredominantlyTamilText,
  parseSubtitles,
  validateYouTubeUrl,
} from './transcriptUtils';
import type { TranscriptSegment } from '../types';

test('validateYouTubeUrl accepts standard, short, embed, and shorts YouTube URLs', () => {
  const watch = validateYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(watch.valid, true);
  assert.equal(watch.videoId, 'dQw4w9WgXcQ');
  assert.equal(watch.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&rel=0');

  const short = validateYouTubeUrl('https://youtu.be/dQw4w9WgXcQ?t=42');
  assert.equal(short.valid, true);
  assert.equal(short.videoId, 'dQw4w9WgXcQ');

  const shorts = validateYouTubeUrl('https://m.youtube.com/shorts/abcdefghijk');
  assert.equal(shorts.valid, true);
  assert.equal(shorts.videoId, 'abcdefghijk');
});

test('validateYouTubeUrl rejects non-YouTube domains, SSRF loopback URLs, and invalid IDs', () => {
  assert.equal(validateYouTubeUrl('http://127.0.0.1:8080/watch?v=dQw4w9WgXcQ').valid, false);
  assert.equal(validateYouTubeUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateYouTubeUrl('javascript:alert(1)').valid, false);
  assert.equal(validateYouTubeUrl('https://evil-youtube.com/watch?v=dQw4w9WgXcQ').valid, false);
  assert.equal(validateYouTubeUrl('https://www.youtube.com/watch?v=short').valid, false);
});

test('parseSubtitles parses both SRT and WebVTT cues with speaker extraction', () => {
  const srt = `1
00:00:01,500 --> 00:00:05,250
Host: Welcome to AI Engineering 2026.

2
00:00:05,500 --> 00:00:10,000
Guest: Neural networks process 16,000 Hz speech.`;

  const cues = parseSubtitles(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].speaker_id, 'Host');
  assert.equal(cues[0].start_time, 1.5);
  assert.equal(cues[0].text, 'Welcome to AI Engineering 2026.');
  assert.equal(cues[1].speaker_id, 'Guest');

  const vtt = `WEBVTT

00:01:02.000 --> 00:01:06.500
வணக்கம் நண்பர்களே`;
  const vttCues = parseSubtitles(vtt);
  assert.equal(vttCues.length, 1);
  assert.equal(vttCues[0].start_time, 62);
  assert.equal(vttCues[0].text, 'வணக்கம் நண்பர்களே');
});

test('deduplicateOverlappingSegments removes chunk-boundary duplicates while preserving genuine repetitions', () => {
  const input: TranscriptSegment[] = [
    {
      segment_id: 1,
      start_time: 55,
      end_time: 60,
      speaker_id: 'Speaker 1',
      source_language: 'English',
      original_text: 'Please pay close attention to this formula.',
      tamil_text: 'இந்த சூத்திரத்தைக் கவனமாகப் பாருங்கள்.',
      confidence: 0.9,
      verification_status: 'verified',
    },
    {
      segment_id: 2,
      start_time: 56,
      end_time: 60.5,
      speaker_id: 'Speaker 1',
      source_language: 'English',
      original_text: 'Please pay close attention to this formula',
      tamil_text: 'இந்த சூத்திரத்தைக் கவனமாகப் பாருங்கள்.',
      confidence: 0.85,
      verification_status: 'verified',
    },
    {
      segment_id: 3,
      start_time: 70,
      end_time: 75,
      speaker_id: 'Speaker 1',
      source_language: 'English',
      original_text: 'Please pay close attention to this formula.',
      tamil_text: 'இந்த சூத்திரத்தைக் கவனமாகப் பாருங்கள்.',
      confidence: 0.94,
      verification_status: 'verified',
    },
  ];

  const { segments, removedCount } = deduplicateOverlappingSegments(input, 6);
  assert.equal(removedCount, 1);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].start_time, 55);
  assert.equal(segments[1].start_time, 70);
});

test('buildVerificationReport accurately distinguishes speech coverage and flags unclear segments', () => {
  const segs: TranscriptSegment[] = [
    {
      segment_id: 1,
      start_time: 0,
      end_time: 10,
      speaker_id: 'Speaker 1',
      source_language: 'English',
      original_text: 'Hello world',
      tamil_text: 'வணக்கம் உலகம்',
      confidence: 0.95,
      verification_status: 'verified',
    },
    {
      segment_id: 2,
      start_time: 10,
      end_time: 20,
      speaker_id: 'Speaker 1',
      source_language: 'English',
      original_text: '[unclear]',
      tamil_text: '[தெளிவற்ற பேச்சு]',
      confidence: 0.4,
      verification_status: 'unclear_speech',
    },
  ];

  const report = buildVerificationReport({
    totalAudioDuration: 25,
    processedAudioDuration: 25,
    detectedSpeechDuration: 20,
    segments: segs,
    duplicateSegmentsRemoved: 1,
    passes: [],
  });

  assert.equal(report.speech_coverage_percentage, 100);
  assert.equal(report.unclear_speech_segments, 1);
  assert.equal(report.verification_status, 'needs_review');
  assert.equal(report.translated_segment_count, 2);
  assert.ok(report.accuracy_disclaimer.includes('not a human-audited accuracy score'));
});

test('timestamp and transcript export formatters preserve Tamil Unicode cleanly', () => {
  assert.equal(formatTimestamp(3665), '01:01:05');
  assert.equal(formatSubtitleTimestamp(65.25, 'srt'), '00:01:05,250');
  assert.equal(formatSubtitleTimestamp(65.25, 'vtt'), '00:01:05.250');
  assert.equal(formatDurationReadable(3720), '1h 02m');

  const srtOut = formatTranscriptExport(
    [
      {
        segment_id: 1,
        start_time: 0,
        end_time: 8,
        speaker_id: 'Speaker 1',
        source_language: 'English',
        original_text: 'Today we learn AI.',
        tamil_text: 'இன்று நாம் செயற்கை நுண்ணறிவு கற்போம்.',
        confidence: 0.95,
        verification_status: 'verified',
      },
    ],
    'srt',
    'tamil',
  );
  assert.ok(srtOut.includes('00:00:00,000 --> 00:00:08,000'));
  assert.ok(srtOut.includes('இன்று நாம் செயற்கை நுண்ணறிவு கற்போம்.'));
});

test('buildAvailableProcessingMethods prioritizes Method 1 when Gemini and public YouTube are available', () => {
  const ready = buildAvailableProcessingMethods({
    geminiConfigured: true,
    youtubePubliclyReachable: true,
    pythonWorkerReachable: false,
  });
  assert.equal(ready.recommended_method, 'method_1_gemini_youtube');
  assert.equal(ready.methods.length, 4);
  assert.equal(ready.methods[0].music_removal_mode, 'speech_distinguished_only');
  assert.equal(ready.methods[2].music_removal_mode, 'raw_audio_separation');

  const fallback = buildAvailableProcessingMethods({
    geminiConfigured: false,
    youtubePubliclyReachable: true,
    captionsAvailable: true,
  });
  assert.equal(fallback.recommended_method, 'method_2_captions');
});

test('buildEducationalGuidance enforces GCE A/L Sri Lankan Tamil terminology and no-summarization rules', () => {
  assert.equal(buildEducationalGuidance({ enabled: false, subject: 'physics' }), '');
  const physicsPrompt = buildEducationalGuidance({ enabled: true, subject: 'physics' });
  assert.ok(physicsPrompt.includes('GCE Advanced Level'));
  assert.ok(physicsPrompt.includes('பௌதிகவியல்'));
  assert.ok(physicsPrompt.includes('Do NOT convert the lecture into short notes'));
  for (const token of ['θ', 'ω', 'α', 'π', 'τ', 'Δ', '√', '∫', 'ω = θ/t', 'v = rω', 'a = rω²', 'τ = Iα', 'L = Iω']) {
    assert.ok(physicsPrompt.includes(token), `Expected physics prompt to include ${token}`);
  }
});

test('detectTranscriptTimeGaps detects internal gaps and tail truncation without false positives', () => {
  const gaps = detectTranscriptTimeGaps(
    [
      { start_time: 0, end_time: 12 },
      { start_time: 45, end_time: 60 },
    ],
    100,
    20,
  );
  assert.equal(gaps.length, 2);
  assert.equal(gaps[0].start_time, 12);
  assert.equal(gaps[0].end_time, 45);
  assert.equal(gaps[1].start_time, 60);
  assert.equal(gaps[1].end_time, 100);
});

test('isPredominantlyTamilText detects Tamil GCE A/L physics speech while allowing embedded formulas and English terms', () => {
  assert.equal(
    isPredominantlyTamilText(
      'கோண வேகம் (Angular Velocity) என்பது ω = θ/t என்ற சமன்பாட்டால் குறிக்கப்படும்; இதன் SI அலகு rad s⁻¹ ஆகும்.',
    ),
    true,
  );
  assert.equal(
    isPredominantlyTamilText('Angular velocity is defined by ω = θ/t measured in rad s⁻¹.'),
    false,
  );
  assert.equal(isPredominantlyTamilText('12345 ω = θ/t'), false);
});

test('detectProblematicSegments flags untranslated, unclear, low-confidence, and missing formula/number segments', () => {
  const segs: TranscriptSegment[] = [
    {
      segment_id: 1,
      start_time: 0,
      end_time: 10,
      speaker_id: 'Teacher',
      source_language: 'English',
      original_text: 'Centripetal acceleration is a = rω² = 9.8 m s⁻².',
      tamil_text: 'மையநோக்கு முடுக்கம் a = rω² = 9.8 m s⁻² ஆகும்.',
      confidence: 0.94,
      verification_status: 'verified',
    },
    {
      segment_id: 2,
      start_time: 10,
      end_time: 20,
      speaker_id: 'Teacher',
      source_language: 'English',
      original_text: 'The angular momentum L = Iω equals 42 kg m² s⁻¹.',
      tamil_text: 'கோண உந்தம் மிக முக்கியமானது.',
      confidence: 0.91,
      verification_status: 'verified',
    },
    {
      segment_id: 3,
      start_time: 20,
      end_time: 28,
      speaker_id: 'Teacher',
      source_language: 'English',
      original_text: 'Torque is tau times alpha.',
      tamil_text: '',
      confidence: 0.55,
      verification_status: 'untranslated',
    },
  ];

  const issues = detectProblematicSegments(segs);
  assert.equal(issues.length, 2);
  assert.equal(issues[0].segment_id, 2);
  assert.ok(issues[0].reasons.some((r) => r.startsWith('missing_symbols:')));
  assert.ok(issues[0].reasons.some((r) => r.startsWith('missing_numbers:')));
  assert.equal(issues[1].segment_id, 3);
  assert.ok(issues[1].reasons.includes('untranslated'));
  assert.ok(issues[1].reasons.includes('low_confidence'));
});

test('computeAdaptiveConcurrency and computeRealtimeThroughput return bounded honest metrics', () => {
  assert.equal(
    computeAdaptiveConcurrency({ cpuCount: 1, freeMemMb: 256, mode: 'maximum_accuracy', hasGpuWorker: false }),
    1,
  );
  const smartConc = computeAdaptiveConcurrency({
    cpuCount: 4,
    freeMemMb: 4096,
    mode: 'smart',
    hasGpuWorker: false,
  });
  assert.ok(smartConc >= 2 && smartConc <= 3);
  const fastConc = computeAdaptiveConcurrency({
    cpuCount: 8,
    freeMemMb: 8192,
    mode: 'fast',
    hasGpuWorker: true,
  });
  assert.ok(fastConc >= 2 && fastConc <= 4);

  const initial = computeRealtimeThroughput({
    totalDurationSeconds: 120,
    processedDurationSeconds: 0,
    elapsedMs: 1500,
  });
  assert.equal(initial.processing_speed_x, null);
  assert.equal(initial.estimated_remaining_seconds, null);

  const active = computeRealtimeThroughput({
    totalDurationSeconds: 120,
    processedDurationSeconds: 60,
    elapsedMs: 10_000,
  });
  assert.equal(active.processing_speed_x, 6);
  assert.equal(active.estimated_remaining_seconds, 10);
});

