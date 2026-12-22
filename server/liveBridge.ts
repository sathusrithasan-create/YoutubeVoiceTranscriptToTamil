import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { Modality, type LiveServerMessage } from '@google/genai';
import type { TamilStyle } from '../src/types.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';
import { DEFAULT_SETTINGS } from './db.ts';
import { isGeminiConfigured, liveAi, mapGeminiError, translateLiveUtterance } from './geminiPipeline.ts';

interface ClientControlMessage {
  type: 'start' | 'audio' | 'pause' | 'resume' | 'stop';
  audio?: string; // base64 16kHz 16-bit PCM
  tamilStyle?: TamilStyle;
  elapsedSec?: number;
  idToken?: string;
}

/**
 * Attaches the real-time WebSocket /ws/live server to the HTTP server.
 * Verifies the Firebase ID token sent in the `start` control message before opening a live Gemini session.
 */
export function attachLiveTranslationWebSocket(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws/live' });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isPaused = false;
    let tamilStyle: TamilStyle = DEFAULT_SETTINGS.tamil_style;
    let lastAudioSentAt = Date.now();
    let lastElapsedSec = 0;
    let segmentCounter = 0;
    let pendingInterim = '';

    const safeSend = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const closeSession = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    };

    clientWs.on('message', async (raw) => {
      let msg: ClientControlMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientControlMessage;
      } catch {
        return;
      }

      if (msg.type === 'start') {
        if (!msg.idToken || typeof msg.idToken !== 'string') {
          safeSend({
            type: 'error',
            error: {
              code: 'UNAUTHORIZED',
              en: 'Please sign in with Google before starting Live Translation.',
              ta: 'நேரலை மொழிபெயர்ப்பைத் தொடங்குவதற்கு முன் Google கணக்கில் உள்நுழையவும்.',
            },
          });
          return;
        }

        try {
          await adminAuth.verifyIdToken(msg.idToken);
        } catch {
          safeSend({
            type: 'error',
            error: {
              code: 'UNAUTHORIZED',
              en: 'Session expired. Please sign in again to start Live Translation.',
              ta: 'அமர்வு காலாவதியானது. மீண்டும் உள்நுழைந்து முயற்சிக்கவும்.',
            },
          });
          return;
        }

        if (!isGeminiConfigured()) {
          safeSend({
            type: 'error',
            error: {
              code: 'MISSING_API_KEY',
              en: 'Server GEMINI_API_KEY is not configured for Live Translation.',
              ta: 'நேரலை மொழிபெயர்ப்பிற்கு சேவையக GEMINI_API_KEY அமைக்கப்படவில்லை.',
            },
          });
          return;
        }

        tamilStyle = msg.tamilStyle ?? DEFAULT_SETTINGS.tamil_style;
        isPaused = false;
        closeSession();

        try {
          liveSession = await liveAi.live.connect({
            model: 'gemini-3.5-transcribe-live',
            config: {
              responseModalities: [Modality.TEXT],
              inputAudioTranscription: {
                languageCodes: [],
              },
            },
            callbacks: {
              onopen: () => {
                safeSend({
                  type: 'status',
                  status: 'listening',
                  model: 'gemini-3.5-transcribe-live + gemini-helium',
                });
              },
              onmessage: async (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (content?.interimInputTranscription?.text) {
                  pendingInterim = content.interimInputTranscription.text;
                  safeSend({
                    type: 'interim',
                    text: pendingInterim,
                    latency_ms: Math.max(20, Date.now() - lastAudioSentAt),
                  });
                }

                const finalChunk = content?.inputTranscription?.text?.trim();
                if (finalChunk) {
                  const t0 = Date.now();
                  segmentCounter += 1;
                  const segId = `live-${segmentCounter}-${t0}`;
                  const segEnd = Number(lastElapsedSec.toFixed(1));
                  const segStart = Number(Math.max(0, segEnd - 4).toFixed(1));

                  try {
                    const translated = await translateLiveUtterance(finalChunk, tamilStyle);
                    const totalLatencyMs = Math.max(50, Date.now() - lastAudioSentAt);
                    safeSend({
                      type: 'subtitle',
                      entry: {
                        id: segId,
                        timestamp_sec: segStart,
                        end_timestamp_sec: segEnd,
                        source_language: translated.source_language,
                        original_text: finalChunk,
                        tamil_text: translated.tamil_text,
                        latency_ms: totalLatencyMs,
                        is_final: true,
                      },
                    });
                  } catch (trErr) {
                    safeSend({
                      type: 'error',
                      error: mapGeminiError(trErr),
                    });
                  }
                }
              },
              onerror: (err: unknown) => {
                safeSend({
                  type: 'error',
                  error: mapGeminiError(err),
                });
              },
              onclose: () => {
                safeSend({ type: 'status', status: 'closed' });
              },
            },
          });
        } catch (err) {
          safeSend({
            type: 'error',
            error: mapGeminiError(err),
          });
        }
        return;
      }

      if (msg.type === 'pause') {
        isPaused = true;
        safeSend({ type: 'status', status: 'paused' });
        return;
      }

      if (msg.type === 'resume') {
        isPaused = false;
        safeSend({ type: 'status', status: 'listening' });
        return;
      }

      if (msg.type === 'stop') {
        closeSession();
        safeSend({ type: 'status', status: 'stopped' });
        return;
      }

      if (msg.type === 'audio' && msg.audio && !isPaused && liveSession) {
        lastAudioSentAt = Date.now();
        if (typeof msg.elapsedSec === 'number') {
          lastElapsedSec = msg.elapsedSec;
        }
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // ignore transient write after close
        }
      }
    });

    clientWs.on('close', () => {
      closeSession();
    });
  });

  return wss;
}
