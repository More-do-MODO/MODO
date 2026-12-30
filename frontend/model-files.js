const assets = new URL("./tts-assets/", import.meta.url);

async function download(path, checksum, retry) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(new URL(path, assets), {
        cache: attempt ? "reload" : checksum ? "force-cache" : "default",
        signal: AbortSignal.timeout(60000)
      });
      if (!response.ok) throw new Error("Speech asset HTTP " + response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (checksum) {
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        const hex = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
        if (hex !== checksum) throw new Error("Invalid speech asset " + path);
      }
      return bytes;
    } catch (error) {
      if (attempt >= 3) throw error;
      retry();
      await new Promise(resolve => setTimeout(resolve, 500 * 3 ** attempt));
    }
  }
}

export async function modelFiles(report) {
  const retry = () => report({retry:true});
  const manifest = JSON.parse(new TextDecoder().decode(await download("manifest.json", null, retry)));
  // 목소리 파일은 고른 것 하나만 받으므로 진행률 계산에는 하나만 넣어요
  const isVoice = name => /^[FM][1-5]\.json$/.test(name) || name === "ort-gpu.wasm"; // 골라서 받는 파일
  const total = Object.entries(manifest).reduce((sum, [name, file]) => sum + (isVoice(name) ? 0 : file.bytes), 0) + (manifest["F3.json"]?.bytes || 0);
  let loaded = 0;
  return async function read(name) {
    const {bytes, partSize, parts, checksums} = manifest[name];
    const data = new Uint8Array(bytes);
    // Slow or failed chunks do not delay or restart the other downloads.
    let next = 0;
    async function fill() {
      while (next < parts.length) {
        const i = next++;
        const chunk = await download(parts[i], checksums[i], retry);
        data.set(chunk, i * partSize);
        loaded += chunk.length;
        report({progress: Math.min(100, Math.floor(loaded * 100 / total))});
      }
    }
    await Promise.all(Array.from({length:Math.min(4, parts.length)}, fill));
    return data;
  };
}
