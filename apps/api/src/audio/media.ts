import fs from 'node:fs';
import crypto from 'node:crypto';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import type { Config } from '../config.js';
import { run } from '../lib/proc.js';
import { HttpError } from '../lib/errors.js';

export interface MediaInfo {
  container: string; durationSec: number; sizeBytes: number; bitRate: number | null;
  video: { codec: string; width: number; height: number; fps: number | null } | null;
  audio: { codec: string; sampleRate: number; channels: number; bitRate: number | null } | null;
  tags: Record<string, string>;
}

export const ffmpegBin = (c: Config) => c.FFMPEG_PATH ?? (ffmpegStatic as unknown as string) ?? 'ffmpeg';
export const ffprobeBin = (c: Config) => c.FFPROBE_PATH ?? ffprobeStatic.path ?? 'ffprobe';

export type Container = 'mov' | 'wav' | 'mp3' | 'flac' | 'ogg' | 'amr';
/** Only these containers are accepted; everything else is rejected before FFmpeg sees it. */
export function sniffContainer(head: Buffer): Container | null {
  if (head.length >= 12 && head.toString('ascii', 4, 8) === 'ftyp') return 'mov';
  if (head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (head.toString('ascii', 0, 4) === 'fLaC') return 'flac';
  if (head.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (head.toString('ascii', 0, 5) === '#!AMR') return 'amr';
  if (head.toString('ascii', 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return 'mp3';
  return null;
}

/** MP4/MOV family files start with a box whose type at bytes 4..8 is `ftyp`. */
export function hasMp4Signature(head: Buffer): boolean {
  return head.length >= 12 && head.toString('ascii', 4, 8) === 'ftyp';
}

export function readHead(file: string, n = 16): Buffer {
  const fd = fs.openSync(file, 'r');
  try { const b = Buffer.alloc(n); const r = fs.readSync(fd, b, 0, n, 0); return b.subarray(0, r); } finally { fs.closeSync(fd); }
}

export function sha256File(file: string): Promise<string> {
  return new Promise((res, rej) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej);
  });
}

export async function probe(cfg: Config, file: string, fmt: Container = 'mov'): Promise<MediaInfo> {
  let r;
  try { r = await run(ffprobeBin(cfg), ['-v', 'error', '-protocol_whitelist', 'file', '-f', fmt, '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 30_000 }); }
  catch (e: any) { throw new HttpError(503, `Media tooling unavailable (${e.message})`, 'tooling_unavailable'); }
  if (r.code !== 0) throw new HttpError(422, 'File is not a readable MP4/WAV container', 'invalid_media');
  let d: any;
  try { d = JSON.parse(r.stdout); } catch { throw new HttpError(422, 'Unreadable media metadata', 'invalid_media'); }
  const v = d.streams?.find((s: any) => s.codec_type === 'video');
  const a = d.streams?.find((s: any) => s.codec_type === 'audio');
  const fps = v?.avg_frame_rate && v.avg_frame_rate !== '0/0' ? (() => { const [n, m] = v.avg_frame_rate.split('/').map(Number); return m ? +(n / m).toFixed(2) : null; })() : null;
  return {
    container: String(d.format?.format_name ?? 'unknown'), durationSec: +Number(d.format?.duration ?? 0), sizeBytes: +Number(d.format?.size ?? 0),
    bitRate: d.format?.bit_rate ? +d.format.bit_rate : null,
    video: v ? { codec: v.codec_name, width: v.width, height: v.height, fps } : null,
    audio: a ? { codec: a.codec_name, sampleRate: +a.sample_rate, channels: a.channels, bitRate: a.bit_rate ? +a.bit_rate : null } : null,
    tags: Object.fromEntries(Object.entries(d.format?.tags ?? {}).slice(0, 20).map(([k, v]) => [k, String(v).slice(0, 200)])),
  };
}

/** Extract first audio stream → mono 22.05 kHz 16-bit PCM WAV. Input protocols are restricted to local files. */
export async function extractAudio(cfg: Config, input: string, output: string, maxSeconds: number, signal?: AbortSignal, fmt: Container = 'mov') {
  const r = await run(ffmpegBin(cfg), ['-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file', '-f', fmt, '-i', input, '-vn', '-map', '0:a:0', '-t', String(maxSeconds), '-ac', '1', '-ar', '22050', '-c:a', 'pcm_s16le', output], { timeoutMs: 180_000, signal });
  if (r.code !== 0) throw new Error(`Audio extraction failed: ${r.stderr.slice(0, 200) || 'ffmpeg error'}`);
}

/** Broader sniffing for the training-data importer (audio formats people commonly download from TTS tools). */
export function sniffAudio(head: Buffer): string | null {
  const a = (o: number, n: number) => head.toString('ascii', o, o + n);
  if (head.length < 12) return null;
  if (a(4, 4) === 'ftyp') return 'mp4/m4a';
  if (a(0, 4) === 'RIFF' && a(8, 4) === 'WAVE') return 'wav';
  if (a(0, 4) === 'fLaC') return 'flac';
  if (a(0, 4) === 'OggS') return 'ogg';
  if (a(0, 4) === 'FORM' && ['AIFF', 'AIFC'].includes(a(8, 4))) return 'aiff';
  if (a(0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return 'mp3';
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm/mkv';
  return null;
}

/** Normalise any accepted audio into 22.05 kHz mono 16-bit WAV (the format the ML tooling reads). Local files only. */
export async function toTrainingWav(cfg: Config, input: string, output: string, maxSeconds = 300) {
  const pr = await run(ffprobeBin(cfg), ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_format', '-show_streams', input], { timeoutMs: 30_000 });
  let d: any = {}; try { d = JSON.parse(pr.stdout); } catch { /* handled below */ }
  if (pr.code !== 0 || !d.streams?.some((s: any) => s.codec_type === 'audio')) throw new HttpError(422, 'No readable audio stream in this file', 'no_audio');
  const r = await run(ffmpegBin(cfg), ['-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file', '-i', input, '-vn', '-map', '0:a:0', '-t', String(maxSeconds), '-ac', '1', '-ar', '22050', '-c:a', 'pcm_s16le', output], { timeoutMs: 180_000 });
  if (r.code !== 0) throw new HttpError(422, `Could not decode audio: ${r.stderr.slice(0, 120)}`, 'decode_failed');
}
