#!/usr/bin/env node
import {
  loadModelDataset,
  simulateContextEviction,
  calculateMonthlyCost,
  compareModels,
  formatMarkdownTable,
} from '../src/index.mjs';

const VERSION = '1.0.0';

function printHelp() {
  console.log(`ouba-rp-token-pricing v${VERSION}
Open MIT JSON token-rate table, context-window eviction simulator, and monthly USD calculator for AI roleplay APIs.
Online interactive calculator & eviction desk bar: https://www.ouba.art/tools/ai-roleplay-api-cost-calculator

Usage:
  ouba-rp-token-pricing models [--json]
  ouba-rp-token-pricing eviction [--context 8192] [--card-tokens 1000] [--lore-tokens 600] [--system-tokens 300] [--user-tokens 80] [--bot-tokens 220] [--turns-per-day 40] [--json]
  ouba-rp-token-pricing cost --model <id> [--turns-per-day 40] [--session-turns 30] [--context 16384] [--card-tokens 1000] [--lore-tokens 600] [--cache-hit 0.7] [--schedule off-peak|peak|blended] [--openrouter none|card|crypto] [--json]
  ouba-rp-token-pricing compare [--turns-per-day 40] [--session-turns 30] [--context 16384] [--cache-hit 0.7] [--schedule blended] [--openrouter none|card|crypto] [--format markdown|json]
  ouba-rp-token-pricing --help | --version
`);
}

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (['--model', '--schedule', '--openrouter', '--format'].includes(a)) {
      flags[a.slice(2)] = args[++i];
    } else if ([
      '--turns-per-day',
      '--session-turns',
      '--context',
      '--card-tokens',
      '--lore-tokens',
      '--system-tokens',
      '--user-tokens',
      '--bot-tokens',
      '--cache-hit',
      '--total-turns',
    ].includes(a)) {
      flags[a.slice(2)] = Number(args[++i]);
    } else if (a.startsWith('--')) {
      flags[a.slice(2)] = true;
    }
  }
  return flags;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(0);
  }
  if (args.includes('--version') || args.includes('-v')) {
    console.log(VERSION);
    process.exit(0);
  }

  const [cmd, ...rest] = args;
  const flags = parseFlags(rest);

  try {
    if (cmd === 'models') {
      const ds = loadModelDataset();
      if (flags.json) {
        console.log(JSON.stringify(ds, null, 2));
      } else {
        console.log(`Ouba RP Token Pricing Table (verified ${ds.verifiedDate}, USD per 1M tokens):`);
        for (const m of ds.models) {
          const r = m.supportsOffPeak ? m.ratesPerMillion.offPeak : m.ratesPerMillion.standard;
          const tag = m.supportsOffPeak ? ' (off-peak; peak 2x)' : '';
          console.log(`  ${m.id.padEnd(18)} ${m.name.padEnd(44)} in $${r.inputCacheMiss} / cache $${r.inputCacheHit} / out $${r.output}${tag}`);
        }
      }
      process.exit(0);
    }

    if (cmd === 'eviction') {
      const sim = simulateContextEviction({
        contextCapTokens: flags.context ?? 8192,
        systemPromptTokens: flags['system-tokens'] ?? 300,
        characterCardTokens: flags['card-tokens'] ?? 1000,
        lorebookTokens: flags['lore-tokens'] ?? 600,
        replyReserveTokens: flags['bot-tokens'] ?? 220,
        avgUserTokensPerTurn: flags['user-tokens'] ?? 80,
        avgAssistantTokensPerTurn: flags['bot-tokens'] ?? 220,
        turnsPerDay: flags['turns-per-day'] ?? 40,
        totalTurns: flags['total-turns'] ?? 60,
      });

      if (flags.json) {
        console.log(JSON.stringify(sim, null, 2));
      } else {
        console.log(`Context Cap: ${sim.contextCapTokens.toLocaleString('en-US')} tokens | Permanent Overhead: ${sim.permanentOverheadTokens.toLocaleString('en-US')} tokens (${sim.permanentSharePct}%)`);
        console.log(`Available Chat History Window: ${sim.availableHistoryTokens.toLocaleString('en-US')} tokens (~${sim.maxTurnsInWindow} turns / ${sim.maxMessagesInWindow} messages at ${sim.tokensPerTurn}t/turn)`);
        console.log(`First Eviction Turn (Turn 1 drops out of memory): Turn ${sim.firstEvictionTurn} (~${sim.daysUntilFirstEviction} days at ${flags['turns-per-day'] ?? 40} turns/day)`);
        if (sim.warning) console.log(`Warning: ${sim.warning}`);
      }
      process.exit(0);
    }

    const commonParams = {
      turnsPerDay: flags['turns-per-day'] ?? 40,
      sessionTurns: flags['session-turns'] ?? 30,
      contextCapTokens: flags.context ?? 16384,
      systemPromptTokens: flags['system-tokens'] ?? 300,
      characterCardTokens: flags['card-tokens'] ?? 1000,
      lorebookTokens: flags['lore-tokens'] ?? 600,
      avgUserTokensPerTurn: flags['user-tokens'] ?? 80,
      avgAssistantTokensPerTurn: flags['bot-tokens'] ?? 220,
      cacheHitRate: flags['cache-hit'] ?? 0.7,
      schedule: flags.schedule || 'blended',
      openRouterFee: flags.openrouter || 'none',
    };

    if (cmd === 'cost') {
      if (!flags.model) throw new Error('Missing --model <id> (run "models" to list available IDs)');
      const result = calculateMonthlyCost(flags.model, commonParams);
      if (flags.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`${result.modelName} (${result.turnsPerDay} turns/day, ${result.effectiveContextCap.toLocaleString('en-US')} context cap)`);
        console.log(`Cost/Turn: $${result.costPerTurnUsd.toFixed(4)} | Cost/Session (${result.sessionTurns}t): $${result.costPerSessionUsd.toFixed(4)}`);
        console.log(`Monthly API: $${result.monthlyApiUsd.toFixed(2)} + OpenRouter Fee (${result.openRouterFeeMode}): $${result.openRouterFeeUsd.toFixed(2)} = $${result.totalMonthlyUsd.toFixed(2)}/mo ($${result.totalAnnualUsd.toFixed(2)}/yr)`);
        console.log(`First Eviction Turn: Turn ${result.firstEvictionTurn} | Break-Even vs Ouba+ ($5/mo): ~${result.breakEvenTurnsPerDayVsOuba} turns/day`);
      }
      process.exit(0);
    }

    if (cmd === 'compare') {
      const comparison = compareModels(commonParams);
      if (flags.format === 'json') {
        console.log(JSON.stringify(comparison, null, 2));
      } else {
        console.log(formatMarkdownTable(comparison));
      }
      process.exit(0);
    }

    throw new Error(`Unknown command "${cmd}". Run with --help to see usage.`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
