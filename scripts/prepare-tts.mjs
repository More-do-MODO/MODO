import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const revision = "75e6727618a02f323c720cba9478152d4bc16ca4";
const source = "https://huggingface.co/Supertone/supertonic-2/resolve/" + revision + "/";
const cache = join(homedir(), ".cache/supertonic2");
const output = "frontend/tts-assets";
const runtime = "node_modules/onnxruntime-web/dist/";
const hashes = {
  "onnx/duration_predictor.onnx": "6d556b3691165c364be91dc0bd894656b5949f5acd2750d8ec2f954010845011",
  "onnx/text_encoder.onnx": "dd5f535ed629f7df86071043e15f541ce1b2ab7f1bdbce4c7892b307bca79fa3",
  "onnx/vector_estimator.onnx": "105e9d66fd8756876b210a6b4aa03fc393b1eaca3a8dadcc8d9a3bc785c86a35",
  "onnx/vocoder.onnx": "19bd51f47a186069c752403518a40f7ea4c647455056d2511f7249691ecddf7c",
  "onnx/tts.json": "ee531d9af9b80438a2ed703e22155ee6c83b12595ab22fd3bb6de94c7502fe96",
  "onnx/unicode_indexer.json": "b7662a73a0703f43b97c0f2e089f8e8325e26f5d841aca393b5a54c509c92df1",
  "voice_styles/F3.json": "7eda5bccb4e6eb7f228fa182462d5fcf982d77628234603599027f0734d70c29",
  LICENSE: "0d944a9110fed9a9602d60e0423a272903e7bd21ab060490774efc77c2275e9f"
};

const sha = data => createHash("sha256").update(data).digest("hex");
async function readOptional(path) {
  try { return await readFile(path); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
}

async function modelFile(path, hash) {
  const local = await readOptional(join(cache, path));
  if (local && sha(local) === hash) return local;
  console.log("Downloading Supertonic 2", path);
  const response = await fetch(source + path, {signal: AbortSignal.timeout(300000)});
  if (!response.ok) throw new Error(path + " HTTP " + response.status);
  const data = Buffer.from(await response.arrayBuffer());
  if (sha(data) !== hash) throw new Error("Unexpected Supertonic 2 file: " + path);
  return data;
}

// Keep the original model bytes. Cloudflare Workers limits individual assets to 25 MiB.
const partSize = 8 * 1024 * 1024;
await mkdir(join(output, "files"), {recursive:true});
const manifest = {};
for (const [path, hash] of Object.entries(hashes)) {
  const name = basename(path);
  const part = i => name === "LICENSE" ? "LICENSE.txt" :
    "files/" + name + "." + hash.slice(0,16) + "." + i + ".bin";
  const digest = createHash("sha256");
  const checksums = [];
  let bytes = 0;
  for (let i = 0; ; i++) {
    const chunk = await readOptional(join(output, part(i)));
    if (!chunk) break;
    digest.update(chunk);
    checksums.push(sha(chunk));
    bytes += chunk.length;
    if (chunk.length < partSize) break;
  }
  if (digest.digest("hex") !== hash) {
    const data = await modelFile(path, hash);
    checksums.length = 0;
    bytes = data.length;
    for (let offset = 0; offset < bytes; offset += partSize) {
      const chunk = data.subarray(offset, offset + partSize);
      checksums.push(sha(chunk));
      await writeFile(join(output, part(offset / partSize)), chunk);
    }
  }
  if (name !== "LICENSE") {
    manifest[name] = {bytes, partSize, checksums, parts: checksums.map((_,i) => part(i))};
  }
}
for (const file of ["ort.wasm.bundle.min.mjs", "ort-wasm-simd-threaded.wasm"]) {
  const data = await readFile(runtime + file);
  const target = join(output, file);
  if (!data.equals(await readOptional(target) ?? Buffer.alloc(0))) await writeFile(target, data);
}
const index = join(output, "manifest.json");
const content = JSON.stringify(manifest);
if ((await readOptional(index))?.toString() !== content) await writeFile(index, content);
const size = Object.values(manifest).reduce((sum, entry) => sum + entry.bytes, 0);
console.log("Supertonic 2 · F3 ·", Math.ceil(size / 1e6), "MB + ONNX Runtime Web");
