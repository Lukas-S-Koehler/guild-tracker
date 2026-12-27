'use client';

import { formatGold } from '@/lib/utils';

export const gps = (n: number) => `${n.toFixed(1)}g`;

/** Profit/loss of paying `cost` gold for shards worth `shardsWorth` gold. */
export function Verdict({ cost, shardsWorth }: { cost: number; shardsWorth: number }) {
  const profit = shardsWorth - cost;
  return profit >= 0 ? (
    <span className="text-green-600 dark:text-green-400 font-medium">✅ +{formatGold(Math.round(profit))}</span>
  ) : (
    <span className="text-red-600 dark:text-red-400 font-medium">❌ −{formatGold(Math.round(-profit))}</span>
  );
}
