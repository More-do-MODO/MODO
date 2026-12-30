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
  // 나머지 목소리: Hugging Face가 알려 주는 git 파일 번호(SHA-1)로 확인해요
  "voice_styles/F1.json": "git:318e17ebf767c6b7c830dbb686bbf913adf402d3", // 여성 1
  "voice_styles/F2.json": "git:0568745d7f3ca36716aff2f19854af33cb440e36", // 여성 2
  "voice_styles/F4.json": "git:a4b8289b64192c0bbc22d6d46540ce5a74af01a3", // 여성 4
  "voice_styles/F5.json": "git:2fa2c32f765060e761e16b563c1e9b918e1e4a0b", // 여성 5
  "voice_styles/M1.json": "git:fb17e7bc3cc7f5a4c4c5a2302f1f6d003a83f45a", // 남성 1
  "voice_styles/M2.json": "git:9fa3aaa1bb82426d720dcf8ab736b5a25d17bc9f", // 남성 2
  "voice_styles/M3.json": "git:faad6b73dc9ce4f4119a37dd39e42993c87eabbf", // 남성 3
  "voice_styles/M4.json": "git:6e9d6e2ea54f66619545500e4733a917cbd39fa6", // 남성 4
  "voice_styles/M5.json": "git:16f7f26487387556d9c9e054dcf0c63ad187e681", // 남성 5
  LICENSE: "0d944a9110fed9a9602d60e0423a272903e7bd21ab060490774efc77c2275e9f"
};

const sha = data => createHash("sha256").update(data).digest("hex");
// 파일이 원본과 같은지 확인 (git 번호는 "blob 크기" 머리말을 붙여 계산해요)
const matches = (data, hash) => hash.startsWith("git:")
  ? createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex") === hash.slice(4)
  : sha(data) === hash;
async function readOptional(path) {
  try { return await readFile(path); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
}

async function modelFile(path, hash) {
  const local = await readOptional(join(cache, path));
  if (local && matches(local, hash)) return local;
  console.log("Downloading Supertonic 2", path);
  const response = await fetch(source + path, {signal: AbortSignal.timeout(300000)});
  if (!response.ok) throw new Error(path + " HTTP " + response.status);
  const data = Buffer.from(await response.arrayBuffer());
  if (!matches(data, hash)) throw new Error("Unexpected Supertonic 2 file: " + path);
  return data;
}

// Keep the original model bytes. Cloudflare Workers limits individual assets to 25 MiB.
const partSize = 8 * 1024 * 1024;
await mkdir(join(output, "files"), {recursive:true});
const manifest = {};
for (const [path, hash] of Object.entries(hashes)) {
  const name = basename(path);
  const part = i => name === "LICENSE" ? "LICENSE.txt" :
    "files/" + name + "." + hash.replace("git:", "").slice(0,16) + "." + i + ".bin";
  const saved = []; // 전에 나눠 둔 조각들
  const checksums = [];
  let bytes = 0;
  for (let i = 0; ; i++) {
    const chunk = await readOptional(join(output, part(i)));
    if (!chunk) break;
    saved.push(chunk);
    checksums.push(sha(chunk));
    bytes += chunk.length;
    if (chunk.length < partSize) break;
  }
  if (!matches(Buffer.concat(saved), hash)) {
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
// GPU용 실행 파일은 25MiB가 넘어서 모델처럼 나눠 둬요
{
  const data = await readFile(runtime + "ort-wasm-simd-threaded.asyncify.wasm");
  const id = sha(data).slice(0, 16), checksums = [], parts = [];
  for (let offset = 0; offset < data.length; offset += partSize) {
    const chunk = data.subarray(offset, offset + partSize);
    parts.push("files/ort-gpu." + id + "." + parts.length + ".bin");
    checksums.push(sha(chunk));
    await writeFile(join(output, parts.at(-1)), chunk);
  }
  manifest["ort-gpu.wasm"] = {bytes: data.length, partSize, checksums, parts};
}
for (const file of ["ort.wasm.bundle.min.mjs", "ort-wasm-simd-threaded.wasm", "ort.webgpu.bundle.min.mjs"]) {
  const data = await readFile(runtime + file);
  const target = join(output, file);
  if (!data.equals(await readOptional(target) ?? Buffer.alloc(0))) await writeFile(target, data);
}
const index = join(output, "manifest.json");
const content = JSON.stringify(manifest);
if ((await readOptional(index))?.toString() !== content) await writeFile(index, content);
const size = Object.values(manifest).reduce((sum, entry) => sum + entry.bytes, 0);
console.log("Supertonic 2 · 목소리 10개 ·", Math.ceil(size / 1e6), "MB + ONNX Runtime Web");
