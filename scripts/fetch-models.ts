// Downloads the MediaPipe models into public/models at BUILD time.
// The app never fetches anything at runtime (MHR08), so models ship inside the bundle.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = "https://storage.googleapis.com/mediapipe-models/";
const MODELS = [
  {
    file: "hand_landmarker.task",
    path: "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    sha256: "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
  },
  {
    file: "pose_landmarker_lite.task",
    path: "pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
    sha256: "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
  },
  {
    file: "face_landmarker.task",
    path: "face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  },
];

const sha256 = (buf: Uint8Array) => createHash("sha256").update(buf).digest("hex");
const outDir = join(import.meta.dirname, "..", "public", "models");
mkdirSync(outDir, { recursive: true });

// GCS sometimes closes the connection mid-download ("TypeError: terminated"), which failed CI
// runs. Retried, as are 5xx/429 and truncated bodies (sha256 mismatch); other 4xx fail at once.
const ATTEMPTS = 5;
const TIMEOUT_MS = 120_000;

class Permanent extends Error {}

async function download(m: (typeof MODELS)[number]): Promise<Uint8Array> {
  const res = await fetch(BASE + m.path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    const msg = `${m.file}: HTTP ${res.status}`;
    throw res.status >= 500 || res.status === 429 ? new Error(msg) : new Permanent(msg);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  const hash = sha256(buf);
  if (hash !== m.sha256) throw new Error(`${m.file}: sha256 mismatch (got ${hash}, ${buf.length} bytes)`);
  return buf;
}

for (const m of MODELS) {
  const target = join(outDir, m.file);
  if (existsSync(target) && sha256(readFileSync(target)) === m.sha256) {
    console.log(`ok       ${m.file}`);
    continue;
  }
  let buf: Uint8Array | undefined;
  for (let attempt = 1; !buf; attempt++) {
    try {
      buf = await download(m);
    } catch (err) {
      if (err instanceof Permanent || attempt === ATTEMPTS) throw err;
      const delay = 1000 * 2 ** (attempt - 1);
      console.warn(`retry    ${m.file} in ${delay / 1000}s (attempt ${attempt}/${ATTEMPTS} failed: ${String(err)})`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  writeFileSync(target, buf);
  console.log(`fetched  ${m.file} (${(buf.length / 1e6).toFixed(1)} MB)`);
}
