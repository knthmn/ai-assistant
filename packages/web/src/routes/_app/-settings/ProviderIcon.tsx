import Anthropic from "@lobehub/icons/es/Anthropic/components/Mono.js";
import Cerebras from "@lobehub/icons/es/Cerebras/components/Mono.js";
import ClaudeCode from "@lobehub/icons/es/ClaudeCode/components/Mono.js";
import Codex from "@lobehub/icons/es/Codex/components/Mono.js";
import DeepSeek from "@lobehub/icons/es/DeepSeek/components/Mono.js";
import Fireworks from "@lobehub/icons/es/Fireworks/components/Mono.js";
import Gemini from "@lobehub/icons/es/Gemini/components/Mono.js";
import Groq from "@lobehub/icons/es/Groq/components/Mono.js";
import Kimi from "@lobehub/icons/es/Kimi/components/Mono.js";
import Minimax from "@lobehub/icons/es/Minimax/components/Mono.js";
import Mistral from "@lobehub/icons/es/Mistral/components/Mono.js";
import OpenAI from "@lobehub/icons/es/OpenAI/components/Mono.js";
import OpenRouter from "@lobehub/icons/es/OpenRouter/components/Mono.js";
import Together from "@lobehub/icons/es/Together/components/Mono.js";
import type { IconType } from "@lobehub/icons/es/types/index.js";
import XAI from "@lobehub/icons/es/XAI/components/Mono.js";
import ZAI from "@lobehub/icons/es/ZAI/components/Mono.js";
import { cn } from "cn";
import { ServerIcon } from "lucide-react";

import {
  isCatalogProviderId,
  type ModelProviderId,
} from "@/definitions/models.defn";

const icons: Record<ModelProviderId, IconType> = {
  "claude-code": ClaudeCode,
  anthropic: Anthropic,
  openai: OpenAI,
  "openai-codex": Codex,
  openrouter: OpenRouter,
  google: Gemini,
  deepseek: DeepSeek,
  moonshotai: Kimi,
  zai: ZAI,
  minimax: Minimax,
  mistral: Mistral,
  xai: XAI,
  groq: Groq,
  cerebras: Cerebras,
  together: Together,
  fireworks: Fireworks,
};

export function ProviderIcon({
  provider,
  className,
}: {
  provider: string;
  className?: string;
}) {
  const Icon = isCatalogProviderId(provider) ? icons[provider] : ServerIcon;
  return (
    <Icon aria-hidden="true" className={cn("size-5 shrink-0", className)} />
  );
}
