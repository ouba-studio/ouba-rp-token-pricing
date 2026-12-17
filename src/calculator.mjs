import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { simulateContextEviction } from './eviction.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODELS_PATH = join(__dirname, '..', 'data', 'models-2026-12.json');

let cachedData = null;

/**
 * Load the verified December 2026 AI roleplay model pricing dataset.
 */
export function loadModelDataset() {
  if (!cachedData) {
    cachedData = JSON.parse(readFileSync(MODELS_PATH, 'utf8'));
  }
  return cachedData;
}

/**
 * Retrieve a model entry by slug ID.
 * @param {string} modelId
 */
export function getModel(modelId) {
  const ds = loadModelDataset();
  return ds.models.find((m) => m.id === modelId) || null;
}

function round4(n) {
  return Number(Number(n).toFixed(4));
}

function round2(n) {
  return Number(Number(n).toFixed(2));
}

/**
 * Resolve effective per-1M token rates for a model given a schedule ('off-peak' | 'peak' | 'blended').
 * For DeepSeek, peak hours are 7 hours/day Mon-Fri (~20.8% of total weekly hours).
 * @param {object} model
 * @param {'off-peak'|'peak'|'blended'} [schedule='blended']
 */
export function resolveModelRates(model, schedule = 'blended') {
  if (!model.supportsOffPeak) {
    return model.ratesPerMillion.standard;
  }
  if (schedule === 'off-peak') return model.ratesPerMillion.offPeak;
  if (schedule === 'peak') return model.ratesPerMillion.peak;

  // Blended: 35 peak hours / 168 total hours per week (~20.83% peak, 79.17% off-peak)
  const peakShare = 35 / 168;
  const offShare = 1 - peakShare;
  const p = model.ratesPerMillion.peak;
  const o = model.ratesPerMillion.offPeak;
  return {
    inputCacheHit: round4(p.inputCacheHit * peakShare + o.inputCacheHit * offShare),
    inputCacheMiss: round4(p.inputCacheMiss * peakShare + o.inputCacheMiss * offShare),
    output: round4(p.output * peakShare + o.output * offShare),
  };
}

/**
 * Compute OpenRouter credit purchase fee on top of monthly inference spend.
 * PayGo Standard card: 5.5% ($0.80 min when spend > 0); crypto: 5.0% (no min).
 * @param {number} monthlyApiUsd
 * @param {'none'|'card'|'crypto'} [feeMode='none']
 */
export function calculateOpenRouterFee(monthlyApiUsd, feeMode = 'none') {
  if (monthlyApiUsd <= 0 || feeMode === 'none') return 0;
  const { openrouterFees } = loadModelDataset();
  if (feeMode === 'crypto') {
    return round2(monthlyApiUsd * openrouterFees.paygoCryptoFeeRate);
  }
  if (feeMode === 'card') {
    return round2(Math.max(openrouterFees.paygoCardMinFeeUsd, monthlyApiUsd * openrouterFees.paygoCardFeeRate));
  }
  return 0;
}

/**
 * Calculate turn-by-turn cumulative API token usage and USD cost for a single RP session
 * (modeling growing chat history capped by contextCapTokens and prefix prompt-caching).
 * @param {object|string} modelOrId
 * @param {{
 *   sessionTurns?: number,
 *   contextCapTokens?: number,
 *   systemPromptTokens?: number,
 *   characterCardTokens?: number,
 *   lorebookTokens?: number,
 *   avgUserTokensPerTurn?: number,
 *   avgAssistantTokensPerTurn?: number,
 *   cacheHitRate?: number,
 *   schedule?: 'off-peak'|'peak'|'blended',
 * }} [params]
 */
export function calculateSessionCost(modelOrId, params = {}) {
  const model = typeof modelOrId === 'string' ? getModel(modelOrId) : modelOrId;
  if (!model) throw new Error(`Unknown model ID "${modelOrId}"`);

  const sessionTurns = Math.max(1, Number(params.sessionTurns ?? 30));
  const avgUser = Math.max(1, Number(params.avgUserTokensPerTurn ?? 80));
  const avgBot = Math.max(1, Number(params.avgAssistantTokensPerTurn ?? 220));
  const cacheHitRate = Math.min(0.95, Math.max(0, Number(params.cacheHitRate ?? 0.7)));
  const effectiveContextCap = Math.min(model.contextWindow, Number(params.contextCapTokens ?? 16384));

  const eviction = simulateContextEviction({
    contextCapTokens: effectiveContextCap,
    systemPromptTokens: params.systemPromptTokens ?? 300,
    characterCardTokens: params.characterCardTokens ?? 1000,
    lorebookTokens: params.lorebookTokens ?? 600,
    replyReserveTokens: avgBot,
    avgUserTokensPerTurn: avgUser,
    avgAssistantTokensPerTurn: avgBot,
    totalTurns: sessionTurns,
  });

  const rates = resolveModelRates(model, params.schedule || 'blended');

  let totalCachedInputTokens = 0;
  let totalUncachedInputTokens = 0;
  let totalOutputTokens = 0;

  for (const step of eviction.timeline) {
    // Turn 1 populates cache (0% hit); turns 2+ reuse cached prefix up to cacheHitRate
    const hitFraction = step.turn === 1 ? 0 : cacheHitRate;
    const cachedIn = Math.round(step.activePromptTokens * hitFraction);
    const uncachedIn = Math.max(0, step.activePromptTokens - cachedIn);
    totalCachedInputTokens += cachedIn;
    totalUncachedInputTokens += uncachedIn;
    totalOutputTokens += avgBot;
  }

  const inputCacheCostUsd = (totalCachedInputTokens / 1_000_000) * rates.inputCacheHit;
  const inputMissCostUsd = (totalUncachedInputTokens / 1_000_000) * rates.inputCacheMiss;
  const outputCostUsd = (totalOutputTokens / 1_000_000) * rates.output;
  const sessionUsd = inputCacheCostUsd + inputMissCostUsd + outputCostUsd;

  return {
    modelId: model.id,
    modelName: model.name,
    effectiveContextCap,
    ratesPerMillion: rates,
    sessionTurns,
    totalCachedInputTokens,
    totalUncachedInputTokens,
    totalInputTokens: totalCachedInputTokens + totalUncachedInputTokens,
    totalOutputTokens,
    sessionUsd: round4(sessionUsd),
    costPerTurnUsd: round4(sessionUsd / sessionTurns),
    firstEvictionTurn: eviction.firstEvictionTurn,
    maxTurnsInWindow: eviction.maxTurnsInWindow,
  };
}

/**
 * Calculate monthly and annual USD cost for an AI roleplay model vs Ouba flat-rate ($59.99/yr).
 * @param {string} modelId
 * @param {{
 *   turnsPerDay?: number,
 *   sessionTurns?: number,
 *   daysPerMonth?: number,
 *   contextCapTokens?: number,
 *   systemPromptTokens?: number,
 *   characterCardTokens?: number,
 *   lorebookTokens?: number,
 *   avgUserTokensPerTurn?: number,
 *   avgAssistantTokensPerTurn?: number,
 *   cacheHitRate?: number,
 *   schedule?: 'off-peak'|'peak'|'blended',
 *   openRouterFee?: 'none'|'card'|'crypto',
 * }} [params]
 */
export function calculateMonthlyCost(modelId, params = {}) {
  const ds = loadModelDataset();
  const turnsPerDay = Math.max(1, Number(params.turnsPerDay ?? 40));
  const sessionTurns = Math.max(1, Number(params.sessionTurns ?? 30));
  const daysPerMonth = Math.max(1, Number(params.daysPerMonth ?? 30));
  const openRouterFeeMode = params.openRouterFee || 'none';

  const session = calculateSessionCost(modelId, { ...params, sessionTurns });
  const monthlyTurns = turnsPerDay * daysPerMonth;
  const sessionsPerMonth = monthlyTurns / sessionTurns;

  const monthlyApiUsd = round2(session.sessionUsd * sessionsPerMonth);
  const openRouterFeeUsd = calculateOpenRouterFee(monthlyApiUsd, openRouterFeeMode);
  const totalMonthlyUsd = round2(monthlyApiUsd + openRouterFeeUsd);
  const totalAnnualUsd = round2(totalMonthlyUsd * 12);

  const oubaAnnualUsd = ds.flatRateBenchmarks.oubaPlusAnnual.annualUsd;
  const oubaMonthlyUsd = ds.flatRateBenchmarks.oubaPlusAnnual.monthlyEquivalentUsd;
  const deltaVsOubaAnnualUsd = round2(totalAnnualUsd - oubaAnnualUsd);

  const breakEvenTurnsPerDayVsOuba = session.costPerTurnUsd > 0
    ? Math.max(1, Math.round(oubaMonthlyUsd / (session.costPerTurnUsd * daysPerMonth)))
    : null;

  return {
    modelId: session.modelId,
    modelName: session.modelName,
    turnsPerDay,
    monthlyTurns,
    sessionTurns,
    effectiveContextCap: session.effectiveContextCap,
    firstEvictionTurn: session.firstEvictionTurn,
    costPerTurnUsd: session.costPerTurnUsd,
    costPerSessionUsd: session.sessionUsd,
    monthlyApiUsd,
    openRouterFeeMode,
    openRouterFeeUsd,
    totalMonthlyUsd,
    totalAnnualUsd,
    oubaAnnualUsd,
    deltaVsOubaAnnualUsd,
    cheaperThanOuba: totalAnnualUsd < oubaAnnualUsd,
    breakEvenTurnsPerDayVsOuba,
  };
}

/**
 * Compare monthly & annual USD spend across all models in models-2026-12.json plus Ouba flat-rate.
 * @param {object} [params]
 */
export function compareModels(params = {}) {
  const ds = loadModelDataset();
  const results = ds.models.map((m) => calculateMonthlyCost(m.id, params));
  results.sort((a, b) => a.totalAnnualUsd - b.totalAnnualUsd);
  return {
    verifiedDate: ds.verifiedDate,
    oubaBenchmark: ds.flatRateBenchmarks.oubaPlusAnnual,
    models: results,
  };
}

/**
 * Format compareModels() output as a copy-paste Markdown table for Reddit / proxy guides.
 * @param {object} comparison Output of compareModels()
 */
export function formatMarkdownTable(comparison) {
  const lines = [
    '| Model / Plan | Context Cap | First Eviction Turn | Cost / 100 Turns | Monthly USD | Annual USD | vs Ouba+ ($59.99/yr) |',
    '| :--- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const m of comparison.models) {
    const per100 = (m.costPerTurnUsd * 100).toFixed(3);
    const deltaSign = m.deltaVsOubaAnnualUsd >= 0 ? '+' : '-';
    const deltaStr = `${deltaSign}$${Math.abs(m.deltaVsOubaAnnualUsd).toFixed(2)}`;
    lines.push(
      `| ${m.modelName} | ${m.effectiveContextCap.toLocaleString('en-US')} | Turn ${m.firstEvictionTurn} | $${per100} | $${m.totalMonthlyUsd.toFixed(2)} | $${m.totalAnnualUsd.toFixed(2)} | ${deltaStr} |`,
    );
  }

  lines.push(
    `| **${comparison.oubaBenchmark.name}** | Persistent Memory | No Eviction | Flat-Rate | **$5.00** | **$59.99** | Baseline |`,
  );

  return lines.join('\n');
}
