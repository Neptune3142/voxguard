import fs from 'node:fs';

/** Parses 16-bit PCM WAV (as written by ffmpeg) into mono float samples. */
export function readWav(file: string): { samples: Float32Array; sampleRate: number } {
  const buf = fs.readFileSync(file);
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
  let pos = 12, sampleRate = 0, channels = 1, bits = 16;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    let size = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') { channels = buf.readUInt16LE(body + 2); sampleRate = buf.readUInt32LE(body + 4); bits = buf.readUInt16LE(body + 14); }
    if (id === 'data') {
      if (bits !== 16) throw new Error('Only 16-bit PCM supported');
      size = Math.min(size, buf.length - body);
      const n = Math.floor(size / 2 / channels), s = new Float32Array(n);
      for (let i = 0; i < n; i++) s[i] = buf.readInt16LE(body + i * 2 * channels) / 32768;
      return { samples: s, sampleRate };
    }
    pos = body + size + (size % 2);
  }
  throw new Error('WAV has no data chunk');
}
