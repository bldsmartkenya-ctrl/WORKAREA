import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function copyPathRecursive(srcPath: string, destPath: string): void {
  if (!fs.existsSync(srcPath)) return;
  const stat = fs.statSync(srcPath);
  if (stat.isDirectory()) {
    fs.mkdirSync(destPath, { recursive: true });
    for (const entry of fs.readdirSync(srcPath)) {
      copyPathRecursive(path.join(srcPath, entry), path.join(destPath, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
  }
}

function cloudflarePagesApiPlugin(): Plugin {
  const rootDir = process.cwd();

  return {
    name: 'cloudflare-pages-api-middleware',
    configureServer(server) {
      server.middlewares.use('/api', async (req: IncomingMessage, res: ServerResponse, next) => {
        try {
          const urlObj = new URL(req.url || '/', 'http://localhost:3000');
          const cleanName = urlObj.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
          if (!cleanName) {
            next();
            return;
          }

          const fnPath = path.join(rootDir, 'functions', 'api', `${cleanName}.js`);
          if (!fs.existsSync(fnPath)) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: `Unknown API route: /api/${cleanName}` }));
            return;
          }

          const method = (req.method || 'GET').toUpperCase();
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) headers.append(k, item);
            } else if (typeof v === 'string') {
              headers.set(k, v);
            }
          }

          const fullUrl = `http://${req.headers.host || 'localhost:3000'}/api${urlObj.pathname}${urlObj.search}`;
          const init: RequestInit = { method, headers };
          if (method !== 'GET' && method !== 'HEAD') {
            const rawBody = await readRequestBody(req);
            if (rawBody.length > 0) {
              init.body = new Uint8Array(rawBody);
            }
          }

          const webRequest = new Request(fullUrl, init);
          const mtime = fs.statSync(fnPath).mtimeMs;
          const mod = await import(`${pathToFileURL(fnPath).href}?v=${mtime}`);

          const methodHandlerMap: Record<string, string> = {
            GET: 'onRequestGet',
            POST: 'onRequestPost',
            PUT: 'onRequestPut',
            PATCH: 'onRequestPatch',
            DELETE: 'onRequestDelete',
            OPTIONS: 'onRequestOptions',
          };

          const handler = mod[methodHandlerMap[method]] || mod.onRequest;
          if (typeof handler !== 'function') {
            res.statusCode = 405;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: `Method ${method} not allowed on /api/${cleanName}` }));
            return;
          }

          const webResponse: Response = await handler({
            request: webRequest,
            env: process.env,
            params: {},
          });

          res.statusCode = webResponse.status;
          webResponse.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });
          const outBuf = Buffer.from(await webResponse.arrayBuffer());
          res.end(outBuf);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, error: message }));
        }
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.join(rootDir, 'dist');
      for (const item of ['data', 'platforms-registry.json', 'HERMES_BRAIN.md', 'SOUL.md']) {
        copyPathRecursive(path.join(rootDir, item), path.join(outDir, item));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), cloudflarePagesApiPlugin()],
  server: {
    port: 3000,
    host: '0.0.0.0',
    strictPort: true,
  },
  preview: {
    port: 3000,
    host: '0.0.0.0',
  },
});
