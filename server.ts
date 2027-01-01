import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  GoogleGenAI,
  Modality,
  Behavior,
  InteractionStatus,
  ThinkingLevel,
  Type,
  type LiveServerMessage,
  type FunctionDeclaration,
} from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const IS_PROD = process.env.NODE_ENV === 'production';

// Dedicated module-scope Live API client configured on v1beta with aistudio-build telemetry header
export const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated module-scope Audio/TTS client configured on v1beta with aistudio-build telemetry header
export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const LIVE_PLATFORMS = [
  { name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev' },
  { name: 'GariSmart Kenya', url: 'https://gari-smart.pages.dev' },
  { name: 'FreightCheck Kenya', url: 'https://freight-61x.pages.dev' },
  { name: 'ShambaShield Kenya', url: 'https://shambashield.pages.dev' },
  { name: 'LeaseShield Kenya', url: 'https://lease-dxh.pages.dev' },
  { name: 'Render Auditor API', url: 'https://global-auditor-api.onrender.com/health' },
];

const checkPlatformsDecl: FunctionDeclaration = {
  name: 'check_platforms',
  description: 'Pings all 5 BuildSmart Kenyan .pages.dev platforms plus global-auditor-api.onrender.com/health and returns live HTTP status codes and latencies.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

const paystackRevenueDecl: FunctionDeclaration = {
  name: 'paystack_revenue',
  description: 'Queries recent Paystack KES transactions and totals from the configured server secret key.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      perPage: { type: Type.INTEGER, description: 'Number of transactions to retrieve (default 10)' },
    },
  },
};

async function executeLiveTool(name: string, args: Record<string, unknown> = {}) {
  if (name === 'check_platforms') {
    const results = await Promise.all(
      LIVE_PLATFORMS.map(async (p) => {
        const started = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const res = await fetch(p.url, { method: 'GET', signal: controller.signal });
          return {
            name: p.name,
            url: p.url,
            status: res.status,
            ok: res.ok,
            latencyMs: Date.now() - started,
          };
        } catch (err) {
          return {
            name: p.name,
            url: p.url,
            status: 0,
            ok: false,
            latencyMs: Date.now() - started,
            error: err instanceof Error ? err.message : 'Fetch error',
          };
        } finally {
          clearTimeout(timer);
        }
      })
    );
    const online = results.filter((r) => r.ok).length;
    return { online, total: results.length, allHealthy: online === results.length, platforms: results };
  }

  if (name === 'paystack_revenue') {
    const secret = process.env.PAYSTACK_SECRET_KEY || '';
    if (!secret) {
      return { configured: false, error: 'PAYSTACK_SECRET_KEY is not set on the server.' };
    }
    const perPage = Math.min(Math.max(Number(args.perPage) || 10, 1), 25);
    const res = await fetch(`https://api.paystack.co/transaction?perPage=${perPage}`, {
      headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
    });
    const data = (await res.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: Array<{ amount?: number; currency?: string; status?: string; channel?: string; paid_at?: string }>;
    };
    if (!res.ok || data.status === false) {
      return { ok: false, status: res.status, error: data.message || 'Paystack API error' };
    }
    const tx = Array.isArray(data.data) ? data.data : [];
    const totalKes = tx
      .filter((t) => t.status === 'success' && (t.currency || 'KES') === 'KES')
      .reduce((sum, t) => sum + Math.round((Number(t.amount) || 0) / 100), 0);
    return { ok: true, count: tx.length, totalKes, recent: tx.slice(0, 5) };
  }

  return { error: `Unsupported live tool: ${name}` };
}

function resolveThinkingLevel(raw: string | null): ThinkingLevel | undefined {
  switch ((raw || '').toLowerCase()) {
    case 'low':
      return ThinkingLevel.LOW;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'high':
      return ThinkingLevel.HIGH;
    case 'minimal':
      return ThinkingLevel.MINIMAL;
    default:
      return undefined;
  }
}

async function mountProductionApiMiddleware(app: express.Express) {
  app.use('/api', async (req, res, next) => {
    try {
      const cleanName = req.path.replace(/^\/+|\/+$/g, '').split('/')[0];
      if (!cleanName || cleanName === 'live' || cleanName === 'live-ws') {
        next();
        return;
      }

      const fnPath = path.join(ROOT_DIR, 'functions', 'api', `${cleanName}.js`);
      if (!fs.existsSync(fnPath)) {
        res.status(404).json({ ok: false, error: `Unknown API route: /api/${cleanName}` });
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks);

      const method = (req.method || 'GET').toUpperCase();
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) v.forEach((item) => headers.append(k, item));
        else if (typeof v === 'string') headers.set(k, v);
      }

      const fullUrl = `http://${req.headers.host || `localhost:${PORT}`}${req.originalUrl}`;
      const init: RequestInit = { method, headers };
      if (method !== 'GET' && method !== 'HEAD' && rawBody.length > 0) {
        init.body = new Uint8Array(rawBody);
      }

      const webRequest = new Request(fullUrl, init);
      const mod = await import(pathToFileURL(fnPath).href);
      const methodMap: Record<string, string> = {
        GET: 'onRequestGet',
        POST: 'onRequestPost',
        PUT: 'onRequestPut',
        PATCH: 'onRequestPatch',
        DELETE: 'onRequestDelete',
        OPTIONS: 'onRequestOptions',
      };
      const handler = mod[methodMap[method]] || mod.onRequest;
      if (typeof handler !== 'function') {
        res.status(405).json({ ok: false, error: `Method ${method} not allowed on /api/${cleanName}` });
        return;
      }

      const webResponse: Response = await handler({ request: webRequest, env: process.env, params: {} });
      res.status(webResponse.status);
      webResponse.headers.forEach((value, key) => res.setHeader(key, value));
      const outBuf = Buffer.from(await webResponse.arrayBuffer());
      res.send(outBuf);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  // Live API status & voice directory endpoints (server-side only; never expose GEMINI_API_KEY)
  app.get('/api/live/status', (_req, res) => {
    res.json({
      ok: true,
      model: 'gemini-4-live',
      apiVersion: 'v1beta',
      configured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/live/voices', async (_req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        ok: false,
        error: 'GEMINI_API_KEY is not configured on the server.',
        voices: [],
      });
      return;
    }
    try {
      const { voices = [] } = await liveAi.voices.list({
        type: ['prebuilt'],
        page_size: 100,
      });
      res.json({ ok: true, voices });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to list Gemini Live voices';
      res.status(500).json({ ok: false, error: message, voices: [] });
    }
  });

  app.post('/api/tts', express.json({ limit: '256kb' }), async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        ok: false,
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const rawText = String(req.body?.text || '').trim();
    if (!rawText) {
      res.status(400).json({ ok: false, error: 'Missing required text for TTS.' });
      return;
    }

    const text = rawText.slice(0, 1500);
    const voice = String(req.body?.voice || 'Charon').trim() || 'Charon';
    const style = String(
      req.body?.style ||
      'Calm, sharp, conversational Kenyan executive operations partner speaking naturally and concisely to Alex Kiigu.'
    ).trim();

    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ ok: false, error: 'TTS model returned empty audio.' });
        return;
      }

      res.json({
        ok: true,
        model: 'gemini-3.8-flash-lite-tts',
        voice,
        mimeType: audio.mime_type || 'audio/wav',
        audioBase64: audio.data,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'TTS generation error';
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post('/api/research-apply', express.json({ limit: '1mb' }), async (req, res) => {
    try {
      const fnPath = path.join(ROOT_DIR, 'functions', 'api', 'research-apply.js');
      const mod = await import(`${pathToFileURL(fnPath).href}?v=${fs.statSync(fnPath).mtimeMs}`);
      const webReq = new Request(`http://${req.headers.host || `localhost:${PORT}`}/api/research-apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      });
      const webRes: Response = await mod.onRequestPost({ request: webReq, env: process.env });
      const result = (await webRes.json()) as {
        ok?: boolean;
        platform?: string;
        url?: string;
        appliedAt?: string;
        benchmarkSummary?: string;
        socialPost?: string;
        actionTitle?: string;
      };

      if (webRes.ok && result.ok) {
        const readJson = <T>(rel: string, fallback: T): T => {
          try {
            return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8')) as T;
          } catch {
            return fallback;
          }
        };
        const writeJson = (rel: string, obj: unknown) => {
          fs.writeFileSync(path.join(ROOT_DIR, rel), JSON.stringify(obj, null, 2) + '\n');
        };

        const now = result.appliedAt || new Date().toISOString();
        const tasksData = readJson<{ tasks?: Array<Record<string, unknown>> }>('data/tasks.json', { tasks: [] });
        const tasks = Array.isArray(tasksData.tasks) ? tasksData.tasks : [];
        tasks.unshift({
          id: `tsk_research_${Date.now()}`,
          title: result.actionTitle || `Apply ${result.platform} research update`,
          bot: 'Caspian',
          column: 'review',
          status: 'Needs Your OK',
          aiDraft: `Benchmark Update (${result.platform}):\n${result.benchmarkSummary || ''}\n\nReport:\n${String(req.body?.report || '').slice(0, 1500)}`,
          createdAt: now,
        });
        writeJson('data/tasks.json', { tasks: tasks.slice(0, 100) });

        const regData = readJson<{ platforms?: Array<Record<string, unknown>>; lastResearchSync?: string }>('platforms-registry.json', { platforms: [] });
        if (Array.isArray(regData.platforms)) {
          const match = regData.platforms.find((p) => p.name === result.platform);
          if (match) {
            match.latestBenchmark = result.benchmarkSummary;
            match.benchmarkUpdatedAt = now;
          }
          regData.lastResearchSync = now;
          writeJson('platforms-registry.json', regData);
        }

        const socialData = readJson<{ posts?: Array<Record<string, unknown>>; totalQueued?: number }>('data/social-queue.json', { posts: [] });
        const posts = Array.isArray(socialData.posts) ? socialData.posts : [];
        if (result.socialPost) {
          posts.unshift({
            id: `research_post_${Date.now()}`,
            platform: result.platform || 'BuildSmart Kenya',
            channel: 'linkedin',
            content: result.socialPost,
            link: result.url || 'https://buildsmart-kenya.pages.dev',
            status: 'queued',
            generatedBy: 'Caspian Deep Research',
            createdAt: now,
            publishedAt: null,
          });
          socialData.posts = posts;
          socialData.totalQueued = posts.filter((p) => p.status === 'queued').length;
          writeJson('data/social-queue.json', socialData);
        }

        const marketData = readJson<Record<string, unknown>>('data/market-intel.json', { domains: {} });
        marketData.lastRefreshedAt = now;
        marketData.lastSummary = result.benchmarkSummary;
        writeJson('data/market-intel.json', marketData);
      }

      res.status(webRes.status).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  if (IS_PROD) {
    await mountProductionApiMiddleware(app);
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Dedicated WebSocket bridge for gemini-4-live (/api/live-ws)
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname === '/api/live-ws') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs, req) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const voiceName = (url.searchParams.get('voice') || 'Charon').trim() || 'Charon';
    const agentName = (url.searchParams.get('agent') || 'Caspian').trim() || 'Caspian';
    const thinkingLevel = resolveThinkingLevel(url.searchParams.get('thinking'));

    if (!process.env.GEMINI_API_KEY) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          error: 'GEMINI_API_KEY is missing on the server. Add your Gemini API key in Settings > Secrets.',
        })
      );
      clientWs.close(1008, 'Missing GEMINI_API_KEY');
      return;
    }

    const sendToClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosed = false;

    try {
      const systemInstruction =
        `You are ${agentName}, the calm, sharp, conversational Kenyan executive operations partner for Alex Kiigu at BuildSmart Systems in Nairobi and Kiambu, Kenya. ` +
        `Speak naturally in concise, direct sentences without robotic jargon, lists, or repetitive disclaimers, and offer practical next steps. You manage 5 live platforms ` +
        `(buildsmart-kenya.pages.dev, gari-smart.pages.dev, freight-61x.pages.dev, shambashield.pages.dev, lease-dxh.pages.dev) ` +
        `plus Render API, KES 500 single audits, KES 8,000-15,000 trial bundles, KES 10,000 funnel activations, and KES 2,000/mo care plans. ` +
        `When asked for live platform status or Paystack revenue, call check_platforms or paystack_revenue and report real numbers.`;

      session = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
          tools: [{ functionDeclarations: [checkPlatformsDecl, paystackRevenueDecl] }],
          systemInstruction,
        },
        callbacks: {
          onopen: () => {
            sendToClient({
              type: 'connected',
              model: 'gemini-4-live',
              voice: voiceName,
              agent: agentName,
            });
          },
          onmessage: async (message: LiveServerMessage) => {
            const content = message.serverContent;

            if (content?.inputTranscription?.text) {
              sendToClient({ type: 'input_transcript', text: content.inputTranscription.text });
            }
            if (content?.outputTranscription?.text) {
              sendToClient({ type: 'output_transcript', text: content.outputTranscription.text });
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendToClient({ type: 'audio', data: part.inlineData.data });
              }
            }

            if (content?.interrupted) {
              sendToClient({ type: 'interrupted' });
            }

            if (content?.interactionStatus) {
              sendToClient({
                type: 'interaction_status',
                status: content.interactionStatus,
                inProgress: content.interactionStatus === InteractionStatus.IN_PROGRESS,
              });
            }

            const calls = message.toolCall?.functionCalls ?? [];
            if (calls.length > 0 && session) {
              for (const call of calls) {
                const fnName = call.name || '';
                const fnArgs = (call.args as Record<string, unknown>) || {};
                const result = await executeLiveTool(fnName, fnArgs).catch((err) => ({
                  error: err instanceof Error ? err.message : 'Tool execution error',
                }));
                sendToClient({ type: 'tool_result', name: fnName, args: fnArgs, result });
                if (!isClosed) {
                  session.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: fnName,
                        response: result,
                      },
                    ],
                  });
                }
              }
            }
          },
          onerror: (errEvent) => {
            const errMsg = errEvent?.message || 'Live API WebSocket error';
            sendToClient({ type: 'error', error: errMsg });
          },
          onclose: (closeEvent) => {
            if (!isClosed) {
              sendToClient({
                type: 'closed',
                code: closeEvent?.code,
                reason: closeEvent?.reason || 'Live session closed',
              });
            }
          },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to gemini-4-live';
      sendToClient({ type: 'error', error: msg });
      clientWs.close(1011, msg.slice(0, 120));
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session || isClosed) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          data?: string;
          text?: string;
          systemInstruction?: string;
        };
        if (msg.type === 'audio' && msg.data) {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'text' && msg.text) {
          session.sendRealtimeInput({ text: msg.text });
        } else if (msg.type === 'context_update' && msg.systemInstruction) {
          session.sendContextUpdate({ systemInstruction: msg.systemInstruction });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    clientWs.on('close', () => {
      isClosed = true;
      try {
        session?.close();
      } catch {
        // Ignore close cleanup errors
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`BuildSmart Workarea server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
