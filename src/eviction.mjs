/**
 * Context-window memory eviction simulator for AI roleplay sessions.
 * Computes the exact turn number when Turn 1 (opening scene / early plot) gets evicted
 * from the active context desk given permanent persona/lorebook overhead and average turn size.
 */

/**
 * Simulate context-window fill and turn-by-turn eviction.
 * @param {{
 *   contextCapTokens?: number,
 *   systemPromptTokens?: number,
 *   characterCardTokens?: number,
 *   lorebookTokens?: number,
 *   replyReserveTokens?: number,
 *   avgUserTokensPerTurn?: number,
 *   avgAssistantTokensPerTurn?: number,
 *   totalTurns?: number,
 *   turnsPerDay?: number,
 * }} [params]
 */
export function simulateContextEviction(params = {}) {
  const contextCapTokens = Math.max(512, Number(params.contextCapTokens ?? 8192));
  const systemPromptTokens = Math.max(0, Number(params.systemPromptTokens ?? 300));
  const characterCardTokens = Math.max(0, Number(params.characterCardTokens ?? 1000));
  const lorebookTokens = Math.max(0, Number(params.lorebookTokens ?? 600));
  const replyReserveTokens = Math.max(0, Number(params.replyReserveTokens ?? 300));
  const avgUserTokensPerTurn = Math.max(1, Number(params.avgUserTokensPerTurn ?? 80));
  const avgAssistantTokensPerTurn = Math.max(1, Number(params.avgAssistantTokensPerTurn ?? 220));
  const totalTurns = Math.max(1, Number(params.totalTurns ?? 60));
  const turnsPerDay = Math.max(1, Number(params.turnsPerDay ?? 30));

  const permanentOverheadTokens = systemPromptTokens + characterCardTokens + lorebookTokens + replyReserveTokens;
  const availableHistoryTokens = Math.max(0, contextCapTokens - permanentOverheadTokens);
  const tokensPerTurn = avgUserTokensPerTurn + avgAssistantTokensPerTurn;

  const contextStarved = availableHistoryTokens < avgUserTokensPerTurn;
  const maxTurnsInWindow = contextStarved
    ? 0
    : Math.floor((availableHistoryTokens - avgUserTokensPerTurn) / tokensPerTurn);
  const firstEvictionTurn = contextStarved ? 1 : maxTurnsInWindow + 2;
  const daysUntilFirstEviction = Number((firstEvictionTurn / turnsPerDay).toFixed(2));
  const permanentSharePct = Number(Math.min(100, (permanentOverheadTokens / contextCapTokens) * 100).toFixed(1));

  // Build turn-by-turn eviction milestones
  const timeline = [];
  for (let turn = 1; turn <= totalTurns; turn += 1) {
    const historyTurnsRetained = Math.min(turn - 1, maxTurnsInWindow);
    const evictedTurns = Math.max(0, (turn - 1) - maxTurnsInWindow);
    const activePromptTokens = Math.min(
      contextCapTokens - replyReserveTokens,
      systemPromptTokens + characterCardTokens + lorebookTokens + (historyTurnsRetained * tokensPerTurn) + avgUserTokensPerTurn,
    );
    const forgottenPct = turn <= 1 ? 0 : Number(((evictedTurns / (turn - 1)) * 100).toFixed(1));

    timeline.push({
      turn,
      activePromptTokens: Math.max(0, activePromptTokens),
      historyTurnsRetained,
      evictedTurns,
      forgottenPct,
    });
  }

  return {
    contextCapTokens,
    permanentOverheadTokens,
    permanentSharePct,
    availableHistoryTokens,
    tokensPerTurn,
    maxTurnsInWindow,
    maxMessagesInWindow: maxTurnsInWindow * 2,
    firstEvictionTurn,
    daysUntilFirstEviction,
    contextStarved,
    warning: contextStarved
      ? `Context starved: permanent overhead (${permanentOverheadTokens}t) leaves less than 1 turn (${tokensPerTurn}t) inside ${contextCapTokens}t cap.`
      : (permanentSharePct > 40
        ? `Permanent card + lorebook overhead consumes ${permanentSharePct}% of your context window; de-bloat W++/lorebook entries to delay early plot eviction.`
        : null),
    timeline,
  };
}
