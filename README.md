# `ouba-rp-token-pricing`

Open MIT JSON token-rate table (`data/models-2026-12.json`), **context-window memory eviction simulator**, and **monthly/annual USD cost calculator** for AI roleplay proxy APIs (DeepSeek V4.1 Flash, DeepSeek V4 Pro, DeepSeek V3.2, Claude Haiku/Sonnet/Opus, Gemini 2.5 Flash/Pro, OpenRouter PayGo fees) compared against flat-rate interactive story apps.

- **100%-Local Browser AI Roleplay API & Context Memory Calculator:** [ouba.art/tools/ai-roleplay-api-cost-calculator](https://www.ouba.art/tools/ai-roleplay-api-cost-calculator)
- **Sister Ouba Tool - Tavern V2/V3 Character Card Token Validator:** [ouba.art/tools/character-card-token-validator](https://www.ouba.art/tools/character-card-token-validator)

[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![dependencies: 0](https://img.shields.io/badge/dependencies-0-22c55e?style=flat-square)](./package.json)
[![Dataset: Dec 2026](https://img.shields.io/badge/rates-2026--12-3b82f6?style=flat-square)](./data/models-2026-12.json)
[![Ouba Tools](https://img.shields.io/badge/Ouba-Free%20Browser%20Tools-c084fc?style=flat-square)](https://www.ouba.art/tools/ai-roleplay-api-cost-calculator)

---

## Features

- **Verified December 2026 API pricing dataset**: Includes official DeepSeek V4.1 Flash (`DeepSeek-V4.1-Flash-1214`) and DeepSeek V4 Pro peak/off-peak cache hit & miss schedules, Anthropic Claude, Google Gemini 2.5, and OpenRouter PayGo Standard fees (`5.5%` with `$0.80` min on card purchases; `5%` crypto).
- **Realistic turn-by-turn cumulative prompt modeling**: Simulates growing chat history on every turn up to `contextCapTokens` with configurable prefix prompt-cache hit rates (`0%` to `95%`), rather than flat per-message guesses.
- **Context-window memory eviction simulator**: Calculates the exact turn number and days of play before Turn 1 (your opening scene and early plot) gets evicted from the context window given your permanent character card + lorebook overhead.
- **Break-even vs flat-rate story apps**: Compares DIY proxy API bills directly against flat-rate persistent-memory apps like Ouba+ (`$59.99/yr` = `$5.00/mo`) and exports copy-paste Markdown tables for `r/SillyTavernAI` and `r/JanitorAI_Official`.

---

## Quick Start (CLI)

```bash
git clone https://github.com/ouba-studio/ouba-rp-token-pricing.git
cd ouba-rp-token-pricing

# Run built-in test suite
npm test

# Print all verified December 2026 model token rates
node bin/ouba-rp-token-pricing.mjs models

# Simulate exact turn number when Turn 1 gets evicted from an 8k context window
node bin/ouba-rp-token-pricing.mjs eviction --context 8192 --card-tokens 1100 --lore-tokens 600 --user-tokens 80 --bot-tokens 220 --turns-per-day 40

# Calculate monthly & annual bill for DeepSeek V4.1 Flash via OpenRouter card checkout
node bin/ouba-rp-token-pricing.mjs cost --model deepseek-flash --turns-per-day 50 --context 16384 --cache-hit 0.7 --schedule off-peak --openrouter card

# Generate a Markdown cost comparison across all models vs Ouba+ ($59.99/yr)
node bin/ouba-rp-token-pricing.mjs compare --turns-per-day 50 --context 16384 --cache-hit 0.7 --openrouter card --format markdown
```

---

## Programmatic ESM API

```js
import {
  simulateContextEviction,
  calculateMonthlyCost,
  compareModels,
  formatMarkdownTable,
} from './src/index.mjs';

const eviction = simulateContextEviction({
  contextCapTokens: 8192,
  characterCardTokens: 1100,
  lorebookTokens: 600,
  avgUserTokensPerTurn: 80,
  avgAssistantTokensPerTurn: 220,
  turnsPerDay: 40,
});
console.log(`Turn 1 evicts at Turn ${eviction.firstEvictionTurn} (${eviction.daysUntilFirstEviction} days)`);

const monthly = calculateMonthlyCost('claude-sonnet', {
  turnsPerDay: 40,
  sessionTurns: 30,
  contextCapTokens: 16384,
  cacheHitRate: 0.7,
  openRouterFee: 'card',
});
console.log(`Monthly: $${monthly.totalMonthlyUsd} | Annual: $${monthly.totalAnnualUsd}`);

console.log(formatMarkdownTable(compareModels({ turnsPerDay: 40, openRouterFee: 'card' })));
```

---

## License

[MIT](./LICENSE) Copyright (c) 2026 Ouba Studio.

## Ouba Open Tools

- **AI Roleplay API & Context Memory Calculator (Browser):** https://www.ouba.art/tools/ai-roleplay-api-cost-calculator
- **Tavern V2/V3 Character Card Token Validator:** https://www.ouba.art/tools/character-card-token-validator
- **Lorebook Trigger Debugger:** https://www.ouba.art/tools/lorebook-trigger-debugger
- **Play persistent-memory interactive stories without API keys on Ouba:** https://www.ouba.art/
- **Contact:** team@ouba.art
