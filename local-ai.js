// GPU 모드: Cloudflare AI 대신 이 컴퓨터의 AI를 불러요. 팀 코드가 쓰는 ai.run()과 같은 모양이에요.
export function localAI(env, fetcher = fetch) { // env는 wrangler.gpu.jsonc의 설정값
  const call = async (url, options) => { // 내 컴퓨터의 AI에게 요청
    const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(60000) }); // 최대 60초 기다리기
    if (!response.ok) throw new Error("Local AI HTTP " + response.status); // 실패하면 오류
    return response.json(); // 결과 읽기
  }; // 요청 끝
  return { // ai.run 흉내
    async run(model, input) { // 모델 실행
      const started = Date.now(); // 시작 시간
      let output; // 결과
      if (input.audio) { // 소리가 오면 음성 인식
        output = await call(env.STT_URL, { method: "POST", body: Buffer.from(input.audio, "base64") }); // faster-whisper에 보내기
      } else { // 아니면 대화 답변
        const data = await call(env.OLLAMA_URL + "/api/chat", { method: "POST", body: JSON.stringify({ // Ollama에 보내기
          model: env.OLLAMA_MODEL, messages: input.messages, stream: false, format: "json", think: false, keep_alive: "1h", // 생각 과정 끄고 모델을 켜 두기
          options: { temperature: input.temperature, num_predict: input.max_completion_tokens, num_ctx: 8192 } // 답 길이와 기억 크기
        }) }); // 요청 끝
        output = { response: data.message.content }; // 팀 코드가 읽는 모양
      } // 나누기 끝
      console.log(`[GPU] ${input.audio ? "음성 인식" : "답변 생성"} ${((Date.now() - started) / 1000).toFixed(1)}초`); // 걸린 시간 (내용은 안 적어요)
      return output; // 돌려주기
    } // 실행 끝
  }; // 모양 끝
} // 함수 끝
