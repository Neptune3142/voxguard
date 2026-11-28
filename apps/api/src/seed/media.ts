import fs from 'node:fs';
import path from 'node:path';
import { run } from '../lib/proc.js';
import { ffmpegBin } from '../audio/media.js';
import type { Config } from '../config.js';

export interface DemoClip { file: string; label: string; expectation: string }

/** Builds demo MP4s from the sample voices in ../deepfake-audio-detector/audio. Returns what it could build. */
export async function buildDemoMedia(cfg: Config, outDir: string, sampleDir: string): Promise<DemoClip[]> {
  fs.mkdirSync(outDir, { recursive: true });
  const ff = ffmpegBin(cfg);
  const find = (re: RegExp) => fs.existsSync(sampleDir) ? fs.readdirSync(sampleDir).filter((f) => re.test(f)).map((f) => path.join(sampleDir, f)) : [];
  const ai = find(/ElevenLabs.*Aria/)[0] ?? find(/ElevenLabs/)[0];
  const human = find(/real_human/)[0];
  const video = ['-f', 'lavfi', '-i', 'color=c=0x1e293b:s=640x360:r=10'];
  const enc = ['-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart'];
  const out: DemoClip[] = [];
  const make = async (name: string, args: string[], label: string, expectation: string) => {
    const f = path.join(outDir, name);
    const r = await run(ff, ['-nostdin', '-v', 'error', '-y', ...args, ...enc, f], { timeoutMs: 120_000 });
    if (r.code === 0) out.push({ file: f, label, expectation }); else console.warn(`demo media ${name} failed: ${r.stderr.slice(0, 200)}`);
  };
  if (human) await make('demo_human_voice.mp4', [...video, '-i', human], '[DEMO] Genuine human recording', 'Real recording of a person. Note: the shipped model is uncalibrated and may over-flag it — ION surfaces that disagreement.');
  if (ai) await make('demo_synthetic_voice.mp4', [...video, '-i', ai], '[DEMO] ElevenLabs synthetic voice', 'Known TTS output (ElevenLabs).');
  if (ai && human) await make('demo_spliced_voice.mp4', [...video, '-i', human, '-i', ai, '-i', human, '-filter_complex', '[1:a][2:a][3:a]concat=n=3:v=0:a=1[a]', '-map', '0:v', '-map', '[a]'], '[DEMO] Spliced: human + synthetic + human', 'Edited audio joined from different sources — exercises edit/discontinuity detection.');
  return out;
}
