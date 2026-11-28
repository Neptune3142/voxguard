import { spawn } from 'node:child_process';

export interface RunResult { code: number | null; stdout: string; stderr: string; timedOut: boolean; aborted: boolean }
export interface RunOpts { timeoutMs?: number; signal?: AbortSignal; maxBytes?: number; env?: NodeJS.ProcessEnv }

/**
 * Safe subprocess execution: argv array only (no shell), minimal environment, output caps,
 * hard timeout, abortable. Never interpolates into a command string.
 */
export function run(cmd: string, args: string[], opts: RunOpts = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const max = opts.maxBytes ?? 4_000_000;
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false, env: opts.env ?? { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C' } });
    let stdout = '', stderr = '', timedOut = false, aborted = false, done = false;
    const kill = () => { try { p.kill('SIGKILL'); } catch { /* already gone */ } };
    const t = opts.timeoutMs ? setTimeout(() => { timedOut = true; kill(); }, opts.timeoutMs) : null;
    const onAbort = () => { aborted = true; kill(); };
    if (opts.signal) { if (opts.signal.aborted) onAbort(); else opts.signal.addEventListener('abort', onAbort, { once: true }); }
    p.stdout.on('data', (d) => { if (stdout.length < max) stdout += d; });
    p.stderr.on('data', (d) => { if (stderr.length < max / 4) stderr += d; });
    p.on('error', (e: NodeJS.ErrnoException) => { if (done) return; done = true; if (t) clearTimeout(t); reject(Object.assign(new Error(`${cmd}: ${e.code ?? e.message}`), { code: e.code })); });
    p.on('close', (code) => { if (done) return; done = true; if (t) clearTimeout(t); opts.signal?.removeEventListener('abort', onAbort); resolve({ code, stdout, stderr, timedOut, aborted }); });
  });
}
