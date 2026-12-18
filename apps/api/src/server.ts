/**
 * Local HTTP server for development and the solo demo. Single process.
 * Started by src/main.ts. PORT defaults to 3000; HOST defaults to 127.0.0.1.
 * Set HOST to a private LAN address only on a trusted network (for the phone demo).
 */
import { createServer } from 'node:http';
import { createApp } from './app.ts';
import { configFromEnv } from './config.ts';

export async function startServer(port = Number(process.env.PORT ?? 3000), host = process.env.HOST ?? '127.0.0.1') {
  const cfg = await configFromEnv();
  const handle = createApp(cfg);
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 64 * 1024) { res.writeHead(413).end(); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', async () => {
      const headers: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(', ') : v;
      const out = await handle({ method: req.method ?? 'GET', path: req.url ?? '/', headers, body: chunks.length ? Buffer.concat(chunks).toString('utf8') : null });
      res.writeHead(out.status, out.headers).end(out.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  console.log(JSON.stringify({ level: 'info', message: 'FestiFlow API listening', url: `http://${host}:${actualPort}`, mode: cfg.mode, modules: cfg.moduleKinds, store: cfg.kv.kind }));
  if (cfg.moduleKinds.queue === 'mock' || cfg.moduleKinds.simulation === 'mock') {
    console.warn('WARNING: running with MOCK modules (local-dev only). The UI shows a MOCK banner.');
  }
  return { server, port: actualPort, close: () => new Promise<void>((r) => server.close(() => r())) };
}
