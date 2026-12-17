import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  loadModelDataset,
  getModel,
  resolveModelRates,
  calculateOpenRouterFee,
  simulateContextEviction,
  calculateSessionCost,
  calculateMonthlyCost,
  compareModels,
  formatMarkdownTable,
} from '../src/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

test('models-2026-12.json contains verified Dec 2026 DeepSeek, Claude, Gemini, and OpenRouter schedules', () => {
  const ds = loadModelDataset();
  assert.equal(ds.verifiedDate, '2026-12-16');
  assert.equal(ds.openrouterFees.paygoCardFeeRate, 0.055);
  assert.equal(ds.openrouterFees.paygoCardMinFeeUsd, 0.80);

  const flash = getModel('deepseek-flash');
  assert.ok(flash);
  assert.equal(flash.ratesPerMillion.offPeak.inputCacheHit, 0.003);
  assert.equal(flash.ratesPerMillion.offPeak.inputCacheMiss, 0.15);
  assert.equal(flash.ratesPerMillion.offPeak.output, 0.60);
  assert.equal(flash.ratesPerMillion.peak.output, 1.20);

  const pro = getModel('deepseek-v4-pro');
  assert.ok(pro);
  assert.equal(pro.ratesPerMillion.peak.output, 3.96);

  assert.ok(getModel('claude-sonnet'));
  assert.ok(getModel('gemini-2.5-flash'));
});

test('OpenRouter PayGo fee enforces 5.5% ($0.80 minimum) for card and 5.0% for crypto', () => {
  assert.equal(calculateOpenRouterFee(10, 'card'), 0.80); // 5.5% of $10 is $0.55 -> $0.80 minimum applies!
  assert.equal(calculateOpenRouterFee(100, 'card'), 5.50);
  assert.equal(calculateOpenRouterFee(10, 'crypto'), 0.50); // No minimum on crypto
  assert.equal(calculateOpenRouterFee(10, 'none'), 0);
});

test('simulateContextEviction accurately computes exact turn when Turn 1 drops from context', () => {
  // Mirrors SpicyChat 4,096 token tier example: 1,000t card + 0 system + 0 lore + 180t reply reserve = 2,916t left
  // At 150t user + 150t bot = 300t/turn -> floor(2916 / 300) = 9 full turns (18 messages) -> Turn 1 evicts at Turn 10
  const sim = simulateContextEviction({
    contextCapTokens: 4096,
    systemPromptTokens: 0,
    characterCardTokens: 1000,
    lorebookTokens: 0,
    replyReserveTokens: 180,
    avgUserTokensPerTurn: 150,
    avgAssistantTokensPerTurn: 150,
    totalTurns: 20,
    turnsPerDay: 20,
  });

  assert.equal(sim.availableHistoryTokens, 2916);
  assert.equal(sim.maxTurnsInWindow, 9);
  assert.equal(sim.firstEvictionTurn, 11);
  assert.equal(sim.timeline.find((t) => t.evictedTurns > 0).turn, sim.firstEvictionTurn);
  assert.equal(sim.timeline[9].evictedTurns, 0); // Turn 10 retains 9 prior turns (Turns 1-9) + Turn 10 user prompt (4,030 <= 4,096)
  assert.equal(sim.timeline[10].evictedTurns, 1); // Turn 11 evicts Turn 1!

  // Context starvation warning
  const starved = simulateContextEviction({
    contextCapTokens: 1024,
    systemPromptTokens: 400,
    characterCardTokens: 700,
    lorebookTokens: 200,
  });
  assert.equal(starved.contextStarved, true);
  assert.ok(starved.warning.includes('Context starved'));
});

test('DeepSeek peak rate is exactly 2x off-peak rate and session cost scales cleanly', () => {
  const flash = getModel('deepseek-flash');
  const off = resolveModelRates(flash, 'off-peak');
  const peak = resolveModelRates(flash, 'peak');
  assert.equal(peak.output, off.output * 2);

  const offSession = calculateSessionCost('deepseek-flash', { schedule: 'off-peak', sessionTurns: 30, cacheHitRate: 0.7 });
  const peakSession = calculateSessionCost('deepseek-flash', { schedule: 'peak', sessionTurns: 30, cacheHitRate: 0.7 });
  assert.ok(Math.abs(peakSession.sessionUsd - offSession.sessionUsd * 2) < 0.001);
});

test('calculateMonthlyCost and compareModels rank DeepSeek Flash cheaper than Claude Sonnet and generate Markdown table', () => {
  const params = {
    turnsPerDay: 50,
    sessionTurns: 40,
    contextCapTokens: 16384,
    cacheHitRate: 0.7,
    openRouterFee: 'card',
  };

  const flashMonthly = calculateMonthlyCost('deepseek-flash', params);
  const sonnetMonthly = calculateMonthlyCost('claude-sonnet', params);
  assert.ok(flashMonthly.totalMonthlyUsd < sonnetMonthly.totalMonthlyUsd);
  assert.ok(sonnetMonthly.totalAnnualUsd > sonnetMonthly.oubaAnnualUsd);

  const comparison = compareModels(params);
  assert.equal(comparison.models[0].modelId, 'deepseek-flash');
  const md = formatMarkdownTable(comparison);
  assert.ok(md.includes('DeepSeek V4.1 Flash'));
  assert.ok(md.includes('Claude Sonnet'));
  assert.ok(md.includes('Ouba (Ouba+ Annual)'));
});

test('CLI models, eviction, cost, and compare commands execute cleanly', () => {
  const cli = join(ROOT, 'bin/ouba-rp-token-pricing.mjs');

  const evictionJson = JSON.parse(
    execFileSync(process.execPath, [cli, 'eviction', '--context', '8192', '--card-tokens', '1000', '--json'], { encoding: 'utf8' }),
  );
  assert.ok(evictionJson.firstEvictionTurn > 10);

  const costJson = JSON.parse(
    execFileSync(process.execPath, [cli, 'cost', '--model', 'claude-sonnet', '--turns-per-day', '40', '--openrouter', 'card', '--json'], { encoding: 'utf8' }),
  );
  assert.equal(costJson.modelId, 'claude-sonnet');
  assert.ok(costJson.openRouterFeeUsd >= 0.80);

  const md = execFileSync(process.execPath, [cli, 'compare', '--format', 'markdown'], { encoding: 'utf8' });
  assert.ok(md.includes('| Model / Plan |'));
});
