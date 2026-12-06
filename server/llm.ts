/**
 * Language-model layer: NVIDIA NIM (OpenAI-compatible chat API). One provider, no fallback: if the key or the model is
 * unavailable the round does not start, because a substituted answer would not be the agent's own.
 */
export interface LlmDecision { probYesPercent: number; reasoning: string; model: string; ms: number }

export interface LlmConfig { provider: "nim"; model: string; url: string; key?: string }

export function llmConfig(env: Record<string, string | undefined>): LlmConfig {
  return {
    provider: "nim",
    // the largest Nemotron followed persona rules most faithfully in our tests; set NIM_MODEL to use another
    model: env.NIM_MODEL || "nvidia/nemotron-3-ultra-550b-a55b",
    url: env.NIM_URL || "https://integrate.api.nvidia.com/v1",
    key: env.NIM_API_KEY,
  };
}

export async function llmReady(cfg: LlmConfig): Promise<{ ok: boolean; detail: string }> {
  if (!cfg.key) return { ok: false, detail: "NIM_API_KEY is not set in .env" };
  try {
    const r = await fetch(`${cfg.url}/models`, { headers: { Authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(8000) });
    if (r.status === 401 || r.status === 403) return { ok: false, detail: "NIM rejected the API key" };
    if (!r.ok) return { ok: false, detail: `NIM answered ${r.status}` };
    const j = (await r.json()) as { data?: { id: string }[] };
    return j.data?.some((m) => m.id === cfg.model) ? { ok: true, detail: `${cfg.model} on NVIDIA NIM` } : { ok: false, detail: `model ${cfg.model} is not available to this key` };
  } catch (e: any) { return { ok: false, detail: `cannot reach NIM: ${e.message}` }; }
}

const unescapeJson = (s: string) => s.replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
/** Pulls the (possibly unfinished) "reasoning" string out of a partial JSON document. */
export function partialReasoning(json: string): string {
  const m = /"reasoning"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(json);
  return m ? unescapeJson(m[1]) : "";
}

const clampPct = (n: unknown) => Math.max(3, Math.min(97, Math.round(Number(n))));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One forecast. Streams the reasoning text as the model writes it, then returns the final decision.
 * Thinking is switched off so the answer arrives in `content`; transient 429/5xx answers are retried with backoff.
 */
export async function decide(cfg: LlmConfig, system: string, user: string, temperature: number, onText?: (reasoningSoFar: string) => void): Promise<LlmDecision> {
  const t0 = Date.now();
  const body = JSON.stringify({
    model: cfg.model, temperature, max_tokens: 420, stream: true,
    response_format: { type: "json_object" },
    chat_template_kwargs: { enable_thinking: false },
    messages: [
      { role: "system", content: `${system}\nReply with JSON only, in this order: {"reasoning": "<2 short sentences>", "probYesPercent": <integer 3 to 97>}.` },
      { role: "user", content: user },
    ],
  });

  let res: Response | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch(`${cfg.url}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${cfg.key}`, "content-type": "application/json" }, body });
    if (res.ok && res.body) break;
    if (res.status !== 429 && res.status < 500) throw new Error(`NIM ${res.status}: ${(await res.text()).slice(0, 200)}`);
    await sleep(2000 * (attempt + 1));
  }
  if (!res?.ok || !res.body) throw new Error(`NIM kept failing (${res?.status})`);

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", acc = "", last = "", lastEmit = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      let frag: string | undefined;
      try { frag = JSON.parse(payload)?.choices?.[0]?.delta?.content; } catch { continue; }
      if (frag) {
        acc += frag;
        const now = Date.now(), txt = partialReasoning(acc);
        if (txt !== last && now - lastEmit > 120) { last = txt; lastEmit = now; onText?.(txt); }
      }
    }
  }
  const start = acc.indexOf("{"), end = acc.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error(`NIM returned no JSON answer (got ${acc.length} characters)`);
  const j = JSON.parse(acc.slice(start, end + 1));
  if (typeof j.reasoning !== "string" || j.probYesPercent === undefined) throw new Error("NIM answer is missing reasoning or probYesPercent");
  onText?.(j.reasoning);
  return { probYesPercent: clampPct(j.probYesPercent), reasoning: j.reasoning.trim(), model: cfg.model, ms: Date.now() - t0 };
}
