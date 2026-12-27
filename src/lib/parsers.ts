import type { ParsedActivity } from '@/types';
import { isQuestContributionEvent, isStockpileQuestEvent } from '@/lib/contributions';

export interface ParseResult {
  members: Record<string, ParsedActivity>;
  memberStatusChanges: Array<{ ign: string; action: 'joined' | 'left' | 'kicked' }>;
}

/**
 * Parse Discord-style activity log
 * Format:
 * * Username
 * Participated in a raid.
 * 1d
 * * Username
 * Contributed 100 Item Name
 * Contributed 200 × Yew Log from inventory to “Quest name”.   (guild quest)
 * Used 1 × Yew Log from the stockpile for “Quest name”.         (ignored: never activity)
 * 2h
 */
export function parseActivityLog(text: string): ParseResult {
  const rawLines = text.split(/\r?\n/);
  const lines = rawLines.map(l => l.trim()).filter(l => l !== '');
  const members: Record<string, ParsedActivity> = {};
  const memberStatusChanges: Array<{ ign: string; action: 'joined' | 'left' | 'kicked' }> = [];

  let currentMember: string | null = null;
  const raidRe = /participated in a raid/i;
  const contributedRe = /contributed\s+([\d,]+)\s+(.+)/i;
  const depositedRe = /deposited\s+([\d,]+)\s+(.+)/i;
  const timeRe = /^\d+[smhdw]$/i;
  const joinedRe = /joined the guild/i;
  const leftRe = /left the guild/i;
  const kickedRe = /kicked from the guild/i;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];

    // strip markdown formatting
    line = line.replace(/__|[*]{1,2}/g, '').trim();

    // skip pure timestamps
    if (!line || timeRe.test(line)) continue;

    // If the original raw line started with '*' treat as username
    const raw = rawLines[i] ?? '';
    const looksLikeStarUser = raw.trim().startsWith('*');

    // Heuristic: if line is followed by an action, treat it as username
    const next = (lines[i + 1] ?? '').trim();
    const nextIsAction = raidRe.test(next) || contributedRe.test(next) || depositedRe.test(next) || isStockpileQuestEvent('', next);

    if (looksLikeStarUser || nextIsAction) {
      // username line
      const ign = line.replace(/^\*\s*/, '').trim();
      currentMember = ign;
      if (ign && !members[ign]) {
        members[ign] = { ign, raids: 0, donations: [], deposits: [] };
      }
      continue;
    }

    // If we reach here and currentMember is null, try to infer: if line itself is an action, skip
    if (!currentMember) {
      // If this line itself is an action but no username above, skip
      if (raidRe.test(line) || contributedRe.test(line) || depositedRe.test(line) || isStockpileQuestEvent('', line)) continue;
      // Otherwise treat as a username fallback
      currentMember = line;
      if (!members[currentMember]) members[currentMember] = { ign: currentMember, raids: 0, donations: [], deposits: [] };
      continue;
    }

    // using stockpile items for a guild quest is never activity
    if (isStockpileQuestEvent('', line)) continue;

    // handle raid
    if (raidRe.test(line)) {
      members[currentMember].raids++;
      continue;
    }

    // handle contribution
    const m = line.match(contributedRe);
    if (m) {
      const qty = parseInt(m[1].replace(/,/g, ''), 10) || 0;
      let item = m[2].trim();
      item = item.replace(/__|[*]{1,2}/g, '').trim();
      if (isQuestContributionEvent('', line)) {
        item = item.replace(/^×\s*/, '').replace(/\s+from\s+.+$/i, '').replace(/\s+to\s+[“"].*$/, '').trim();
        members[currentMember].donations.push({ item, quantity: qty, quest: true });
        continue;
      }
      members[currentMember].donations.push({ item, quantity: qty });
      continue;
    }

    // handle deposit (guild hall)
    const d = line.match(depositedRe);
    if (d) {
      const qty = parseInt(d[1].replace(/,/g, ''), 10) || 0;
      let item = d[2].trim();
      item = item.replace(/__|[*]{1,2}/g, '').trim();
      members[currentMember].deposits.push({ item, quantity: qty });
      continue;
    }

    // detect member status changes
    if (joinedRe.test(line)) {
      memberStatusChanges.push({ ign: currentMember, action: 'joined' });
      continue;
    }
    if (leftRe.test(line)) {
      memberStatusChanges.push({ ign: currentMember, action: 'left' });
      continue;
    }
    if (kickedRe.test(line)) {
      memberStatusChanges.push({ ign: currentMember, action: 'kicked' });
      continue;
    }
  }

  return { members, memberStatusChanges };
}


/**
 * Get unique item names from parsed activity data (both donations and deposits)
 */
export function getUniqueItems(parsedData: ParseResult): string[] {
  const items = new Set<string>();

  for (const member in parsedData.members) {
    parsedData.members[member].donations.forEach(donation => {
      items.add(donation.item);
    });
    parsedData.members[member].deposits.forEach(deposit => {
      items.add(deposit.item);
    });
  }

  return Array.from(items);
}

/**
 * Parse challenge data
 * Format:
 * 35
 * Siren's Soulstone21h
 * 0
 * Minotaur Hide21h
 * 
 * Quantity on one line, item name (with optional timestamp suffix) on next
 */
export function parseChallengeData(text: string): Array<{ name: string; quantity: number }> {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l);
  const items: Array<{ name: string; quantity: number }> = [];

  for (let i = 0; i < lines.length; i++) {
    let cell = lines[i];

    // Remove whitespace and normalize
    cell = cell.replace(/\s+/g, '');

    // Check if this line contains ONLY digits and commas (quantity)
    if (/^[\d,]+$/.test(cell)) {
      const quantity = parseInt(cell.replace(/,/g, ''));

      // Look ahead for item name on next line
      if (i + 1 < lines.length) {
        let nextCell = lines[i + 1].trim();

        // Remove timestamp suffix (23h, 1d, 2h, etc.)
        const itemName = nextCell.replace(/\d+[hHdDmMsS]+$/, '').trim();

        if (itemName && itemName !== '') {
          items.push({
            name: itemName,
            quantity: quantity
          });

          // Skip next line since we processed it
          i++;
        }
      }
    }
  }

  return items;
}

export interface ParsedGuildQuest {
  title: string;
  items: Array<{ name: string; quantity: number }>;
  guildXp: number | null;
  marks: number | null;
  shards: number | null;
}

/**
 * Parse the in-game "Pick one quest for your guild" panel. Layout per quest:
 *   Title
 *   Item name / quantity   (repeated)
 *   500 Guild XP
 *   1 Mark
 *   522
 *   Shards
 * Header/intro lines become empty "quests" and are dropped.
 */
export function parseGuildQuests(text: string): ParsedGuildQuest[] {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const isNum = (s: string | undefined) => !!s && /^[\d,]+$/.test(s.replace(/\s+/g, ''));
  const num = (s: string) => parseInt(s.replace(/[^\d]/g, ''), 10);

  const quests: ParsedGuildQuest[] = [];
  let cur: ParsedGuildQuest | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];

    // Rewards (checked first: "1 Mark" followed by "522" must not read as an item).
    const xp = line.match(/^([\d,]+)\s*guild\s*xp$/i);
    if (xp) { if (cur) cur.guildXp = num(xp[1]); continue; }
    const mark = line.match(/^([\d,]+)\s*marks?$/i);
    if (mark) { if (cur) cur.marks = num(mark[1]); continue; }
    if (isNum(line) && next && /^shards?$/i.test(next)) {
      if (cur) cur.shards = num(line);
      i++;
      continue;
    }
    const inlineShards = line.match(/^([\d,]+)\s*shards?$/i);
    if (inlineShards) { if (cur) cur.shards = num(inlineShards[1]); continue; }

    if (isNum(line)) continue; // stray number

    if (isNum(next)) {
      // Item name followed by its quantity. Strip timer suffix like "21h".
      const name = line.replace(/\d+[hHdDmMsS]+$/, '').trim();
      if (!cur) cur = { title: 'Quest', items: [], guildXp: null, marks: null, shards: null };
      if (!quests.includes(cur)) quests.push(cur);
      cur.items.push({ name, quantity: num(next!) });
      i++;
      continue;
    }

    // Text line not followed by a number → new quest title.
    cur = { title: line, items: [], guildXp: null, marks: null, shards: null };
    quests.push(cur);
  }

  return quests.filter(q => q.items.length > 0);
}
