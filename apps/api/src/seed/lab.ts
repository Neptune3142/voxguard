import http from 'node:http';

/**
 * ION Lab Target — a deliberately misconfigured LOCAL web server (127.0.0.1 only) used to demonstrate the
 * assessment engine without touching anyone else's systems. All secrets in it are fake.
 */
export function startLab(port = 9080, opts: { delayMs?: number } = {}): Promise<{ close: () => Promise<void>; port: number; tokens: Set<string> }> {
  const tokens = new Set<string>();
  const server = http.createServer((req, res) => {
    if (opts.delayMs) return void setTimeout(() => handle(req, res), opts.delayMs);
    handle(req, res);
  });
  const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = (req.url ?? '/').split('?')[0];
    if (url === '/.git/HEAD') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return void res.end('ref: refs/heads/main\n'); }
    if (url === '/.env') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return void res.end('APP_ENV=production\nDATABASE_URL=postgres://demo:FAKE-NOT-A-REAL-SECRET@db.internal/app\nSTRIPE_KEY=sk_demo_FAKE_000000\n'); }
    if (url === '/.well-known/ion-verification.txt') { res.writeHead(200); return void res.end([...tokens].join('\n')); }
    if (url === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return void res.end('User-agent: *\nDisallow: /admin\n'); }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', Server: 'Apache/2.4.49 (Unix)', 'X-Powered-By': 'PHP/7.4.3',
      'Set-Cookie': ['PHPSESSID=demo123; Path=/', 'theme=dark; Path=/'],
      'Access-Control-Allow-Origin': req.headers.origin ?? '*', 'Access-Control-Allow-Credentials': 'true',
    });
    res.end('<!doctype html><html><head><meta name="generator" content="WordPress 5.8"><title>ION Lab Target</title></head><body><h1>ION Lab Target</h1><p>Deliberately misconfigured demo site. <img src="/wp-content/x.png"></p></body></html>');
  };
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ port: (server.address() as any).port, tokens, close: () => new Promise((r) => server.close(() => r())) }));
  });
}

// Standalone: `npm run lab`
if (process.argv[1]?.endsWith('lab.ts')) startLab(Number(process.env.LAB_PORT) || 9080).then((l) => console.log(`ION Lab Target on http://127.0.0.1:${l.port} (deliberately insecure — local demo only)`));
