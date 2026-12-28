export const sampleRate = 48_000;

/** The finished samples and the exports are mono PCM16. Skip optional RIFF metadata. */
export function decode(file: Buffer): Float32Array {
  if (file.toString("ascii", 0, 4) !== "RIFF" || file.toString("ascii", 8, 12) !== "WAVE")
    throw new Error("Expected a WAV file");
  let validFormat = false;
  for (let offset = 12; offset + 8 <= file.length; ) {
    const tag = file.toString("ascii", offset, offset + 4);
    const size = file.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > file.length) throw new Error("Truncated WAV chunk");
    if (tag === "fmt ") {
      validFormat =
        size >= 16 &&
        file.readUInt16LE(start) === 1 &&
        file.readUInt16LE(start + 2) === 1 &&
        file.readUInt32LE(start + 4) === sampleRate &&
        file.readUInt16LE(start + 14) === 16;
    }
    if (tag === "data") {
      if (!validFormat || !size || size % 2) throw new Error("Expected 48 kHz mono PCM16");
      const samples = new Float32Array(size / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = file.readInt16LE(start + 2 * i) / 32768;
      return samples;
    }
    offset = start + size + (size % 2);
  }
  throw new Error("Missing WAV data");
}

export function encode(samples: Float32Array, gain: number): Buffer {
  const file = Buffer.alloc(44 + samples.length * 2);
  file.write("RIFF");
  file.writeUInt32LE(file.length - 8, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(sampleRate, 24);
  file.writeUInt32LE(sampleRate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(file.length - 44, 40);
  for (const [i, sample] of samples.entries())
    file.writeInt16LE(Math.round(sample * gain * 32767), 44 + i * 2);
  return file;
}
