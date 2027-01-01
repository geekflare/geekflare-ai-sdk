// Typechecked in CI against the built package with each supported `ai` version. Not run.
import { generateText, streamText, type ToolSet } from "ai";

import { geekflareSearch, geekflareTools } from "@geekflare/ai-sdk";

const model = "openai/gpt-5";

export const single = () => generateText({ model, prompt: "hi", tools: { search: geekflareSearch({ limit: 5 }) } });
export const all = () => streamText({ model, prompt: "hi", tools: geekflareTools() });
export const toolSet: ToolSet = geekflareTools();

// Tool inputs keep their types.
export async function inputs() {
  const { toolCalls } = await single();
  for (const call of toolCalls) {
    if (call.dynamic) continue;
    const query: string = call.input.query;
    // @ts-expect-error `query` is a string, so `input` must not have become `any`.
    const wrong: number = call.input.query;
    void [query, wrong];
  }
}
