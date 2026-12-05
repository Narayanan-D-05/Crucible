/** Language-model layer. Default: a local model through Ollama (no key, no cost). Optional: Anthropic when ANTHROPIC_API_KEY is set. */
export interface LlmDecision { probYesPercent: number; reasoning: string; model: string; ms: number }

export interface LlmConfig { provider: "ollama" | "anthropic"; model: string; url: string; key?: string }

export function llmConfig(env: Record<string, string | undefined>): LlmConfig {
  const provider = (env.LLM_PROVIDER || (env.ANTHROPIC_API_KEY ? "anthropic" : "ollama")) as LlmConfig["provider"];
  return provider === "anthropic"
    ? { provider, model: env.ANTHROPIC_MODEL || "claude-haiku-5-5", url: "https://api.anthropic.com", key: env.ANTHROPIC_API_KEY }
    : { provider, model: env.OLLAMA_MODEL || "qwen3.5:4b", url: env.OLLAMA_URL || "http://localhost:11434" };
}

export async function llmReady(cfg: LlmConfig): Promise<{ ok: boolean; detail: string }> {
  try {
    if (cfg.provider === "anthropic") return cfg.key ? { ok: true, detail: "anthropic key present" } : { ok: false, detail: "ANTHROPIC_API_KEY missing" };
    const r = await fetch(`${cfg.url}/api/tags`, { signal: AbortSignal.timeout(4000) });
    const tags = (await r.json()) as { models?: { name: string }[] };
    const has = tags.models?.some((m) => m.name === cfg.model);
    return has ? { ok: true, detail: `${cfg.model} on ${cfg.url}` } : { ok: false, detail: `model ${cfg.model} not pulled in Ollama` };
  } catch (e: any) { return { ok: false, detail: `cannot reach ${cfg.url}: ${e.message}` }; }
}

const unescapeJson = (s: string) => s.replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
/** Pulls the (possibly unfinished) "reasoning" string out of a partial JSON document. */
export function partialReasoning(json: string): string {
  const m = /"reasoning"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(json);
  return m ? unescapeJson(m[1]) : "";
}

const SCHEMA = {
  type: "object",
  properties: { reasoning: { type: "string" }, probYesPercent: { type: "integer", minimum: 3, maximum: 97 } },
  required: ["reasoning", "probYesPercent"],
};

/** One forecast. Streams the reasoning text as it is written, then returns the final decision. */
export async function decide(cfg: LlmConfig, system: string, user: string, temperature: number, onText?: (reasoningSoFar: string) => void): Promise<LlmDecision> {
  const t0 = Date.now();
  if (cfg.provider === "anthropic") {
    const r = await fetch(`${cfg.url}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": cfg.key!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: cfg.model, max_tokens: 400, temperature, system: `${system}\nReply with JSON only: {"reasoning": string, "probYesPercent": integer 3..97}.`, messages: [{ role: "user", content: user }] }),
    });
    if (!r.ok) throw new Error(`anthropic ${r.status}: ${await r.text()}`);
    const text = ((await r.json()) as any).content?.[0]?.text ?? "";
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    onText?.(String(j.reasoning));
    return { probYesPercent: clampPct(j.probYesPercent), reasoning: String(j.reasoning), model: cfg.model, ms: Date.now() - t0 };
  }
  const res = await fetch(`${cfg.url}/api/chat`, {
    method: "POST",
    body: JSON.stringify({
      model: cfg.model, stream: true, think: false, format: SCHEMA,
      options: { temperature, num_predict: 380 },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
  });
  if (!res.ok || !res.body) throw new Error(`ollama ${res.status}: ${await res.text()}`);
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
      if (!line) continue;
      const frag = JSON.parse(line)?.message?.content;
      if (frag) {
        acc += frag;
        const now = Date.now();
        const txt = partialReasoning(acc);
        if (txt !== last && now - lastEmit > 120) { last = txt; lastEmit = now; onText?.(txt); }
      }
    }
  }
  const j = JSON.parse(acc);
  onText?.(String(j.reasoning));
  return { probYesPercent: clampPct(j.probYesPercent), reasoning: String(j.reasoning).trim(), model: cfg.model, ms: Date.now() - t0 };
}

const clampPct = (n: unknown) => Math.max(3, Math.min(97, Math.round(Number(n))));
