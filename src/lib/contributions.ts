// What kind of guild contribution a `donations` row / activity event is.
//
// Guild activity event types (live API, 2026-12-18):
//  - CHALLENGE_CONTRIBUTION        "Contributed 150 Siren's Scales"                                   → challenge
//  - QUEST_CONTRIBUTION            "Contributed 200 × Yew Log from inventory to “Rebuild the forest walkways”." → quest
//  - STOCKPILE_QUEST_CONTRIBUTION  "Used 1 × Yew Log from the stockpile for “Rebuild the forest walkways”."    → never counted
//  - DEPOSITED_STOCKPILE           guild hall stockpile deposit                                        → deposit
//
// Guild quests can be filled from the stockpile, so by default members should deposit to the stockpile and
// leaders fill the quest. Per-guild setting `count_quest_contributions` (default false) decides whether a
// member's own inventory hand-ins count toward the daily. Stockpile use is never activity: the depositor
// already got the credit.
//
// Rows in `donations` carry the kind as an item_name prefix. Quest rows record whether they counted when
// processed, so history stays right if the setting changes later:
//   [QUEST] item            counted toward gold_donated
//   [QUEST-UNCOUNTED] item  shown for reference only

export type ContributionKind = 'challenge' | 'quest' | 'deposit';

export const DEPOSIT_PREFIX = '[DEPOSIT] ';
export const QUEST_PREFIX = '[QUEST] ';
export const QUEST_UNCOUNTED_PREFIX = '[QUEST-UNCOUNTED] ';

/** Guild setting key; default false. */
export const COUNT_QUEST_SETTING = 'count_quest_contributions';
export const countQuestContributions = (settings: Record<string, unknown> | null | undefined): boolean =>
  settings?.[COUNT_QUEST_SETTING] === true;

export function contributionKind(itemName: string): ContributionKind {
  if (itemName.startsWith('[DEPOSIT]')) return 'deposit';
  if (itemName.startsWith('[QUEST')) return 'quest';
  return 'challenge';
}

/** False only for quest rows recorded while the guild didn't count quest hand-ins. */
export function contributionCounted(itemName: string): boolean {
  return !itemName.startsWith('[QUEST-UNCOUNTED]');
}

/** Item name without the kind prefix. */
export function contributionItem(itemName: string): string {
  return itemName.replace(/^\[(DEPOSIT|QUEST|QUEST-UNCOUNTED)\]\s*/, '');
}

/** Stockpile use for a quest ("Used 1 × Yew Log from the stockpile for “…”"). Never activity. */
export function isStockpileQuestEvent(type: string, text: string): boolean {
  if (type.toUpperCase() === 'STOCKPILE_QUEST_CONTRIBUTION') return true;
  return /^used\s+[\d,]+\s*×.*\bfrom\s+the\s+stockpile\b/i.test(text.trim());
}

/** A member's own inventory hand-in to a guild quest. */
export function isQuestContributionEvent(type: string, text: string): boolean {
  if (isStockpileQuestEvent(type, text)) return false;
  if (type.toUpperCase() === 'QUEST_CONTRIBUTION') return true;
  return /contributed\s+[\d,]+\s*×.*\bto\s+[“"]/i.test(text);
}

/** Quest name from the event text, e.g. “Rebuild the forest walkways”. */
export function questName(text: string): string | null {
  const m = text.match(/\b(?:to|for)\s+[“"](.+?)[”"]/);
  return m ? m[1] : null;
}

export const QUEST_NOTE_COUNTED = 'counts toward the daily, but challenges give the guild more marks';
export const QUEST_NOTE_UNCOUNTED = "not counted: deposit to the stockpile instead, leaders fill quests from it";
export const questNote = (counted: boolean) => (counted ? QUEST_NOTE_COUNTED : QUEST_NOTE_UNCOUNTED);
