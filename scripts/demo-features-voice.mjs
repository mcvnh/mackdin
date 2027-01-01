/**
 * The narrator of the feature video: Kokoro (Apache 2.0), a speech model that runs on this machine. It lives
 * outside the repository, in ~/.cache/mackdin-voice (or $MACKDIN_VOICE). To set it up on another machine:
 *
 *   mkdir -p ~/.cache/mackdin-voice && cd ~/.cache/mackdin-voice && npm init -y && npm i kokoro-js@1.2.1
 *
 * The first run downloads the model (92 MB) from huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const HOME = process.env.MACKDIN_VOICE ?? join(homedir(), ".cache/mackdin-voice");
export const VOICE_RATE = 24000;

/** Each line as samples, with the silence around it cut off. Lines already spoken come from the cache. */
export async function speak(lines, { voice = "af_heart", speed = 1.08 } = {}) {
  const cache = join(HOME, "lines");
  mkdirSync(cache, { recursive: true });
  let tts = null;
  const out = [];
  for (const line of lines) {
    const file = join(cache, `${createHash("sha256").update(JSON.stringify([line, voice, speed])).digest("hex").slice(0, 24)}.f32`);
    if (!existsSync(file)) {
      if (!tts) {
        const lib = join(HOME, "node_modules/kokoro-js/dist/kokoro.js");
        if (!existsSync(lib)) throw new Error(`the narrator is not set up in ${HOME}: see scripts/demo-features-voice.mjs`);
        const { KokoroTTS } = await import(pathToFileURL(lib));
        const { env } = await import(pathToFileURL(join(HOME, "node_modules/@huggingface/transformers/dist/transformers.node.mjs")));
        env.cacheDir = join(HOME, "models");
        tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
      }
      const { audio } = await tts.generate(line, { voice, speed });
      const loud = (v) => Math.abs(v) > 0.012;
      const from = Math.max(0, audio.findIndex(loud) - 240);
      const to = Math.min(audio.length, audio.findLastIndex(loud) + 1200);
      writeFileSync(file, Buffer.from(Float32Array.from(audio.slice(from, to)).buffer));
    }
    const raw = readFileSync(file);
    out.push(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)));
  }
  return out;
}
