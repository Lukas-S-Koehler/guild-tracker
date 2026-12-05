/**
 * Provably fair giveaway draws (Dream Hub E3, docs/giveaways.md).
 *
 * Randomness comes from drand quicknet: a public beacon that publishes a new random value every 3 s.
 * A giveaway names a future round before it closes, so nobody (staff included) can know the result
 * in advance, and anyone can recompute it afterwards:
 *
 *   ids    = entrant Discord IDs, sorted as strings
 *   seed   = sha256(randomness_hex + ":" + giveaway_id)
 *   order  = Fisher–Yates shuffle of ids, j = uniform(0..i) from sha256(seed + ":" + counter)
 *   winners = first eligible N of order; rerolls take the next ones
 *
 * Dice (Daily Double): uniform 1–6 from sha256(randomness + ":" + giveaway_id + ":dice:" + place).
 */
import { createHash } from 'crypto';

export const DRAND_CHAIN = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
const DRAND_GENESIS = 1692803367;
const DRAND_PERIOD = 3;
const DRAND_HOSTS = ['https://api.drand.sh', 'https://api2.drand.sh', 'https://drand.cloudflare.com'];

/** First drand round published at or after this time. */
export function roundAt(ms: number): number {
  const s = Math.ceil(ms / 1000);
  return Math.max(1, Math.ceil((s - DRAND_GENESIS) / DRAND_PERIOD) + 1);
}
export const roundTimeMs = (round: number) => (DRAND_GENESIS + (round - 1) * DRAND_PERIOD) * 1000;
export const drandUrl = (round: number) => `${DRAND_HOSTS[0]}/${DRAND_CHAIN}/public/${round}`;

/** Randomness (hex) of a round, or null when it isn't published yet / every host failed. */
export async function fetchRound(round: number): Promise<string | null> {
  for (const host of DRAND_HOSTS) {
    try {
      const res = await fetch(`${host}/${DRAND_CHAIN}/public/${round}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (res.status === 425) return null; // too early: same answer from every host
      if (!res.ok) continue;
      const j = (await res.json()) as { round?: number; randomness?: string };
      if (j.round === round && typeof j.randomness === 'string' && /^[0-9a-f]{64}$/.test(j.randomness)) return j.randomness;
    } catch {
      // try the next host
    }
  }
  return null;
}

/** Wait (up to maxMs) for a round that is due within a few seconds. */
export async function waitForRound(round: number, maxMs = 12000): Promise<string | null> {
  const until = Date.now() + maxMs;
  for (;;) {
    const wait = roundTimeMs(round) - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait + 300, until - Date.now())));
    const r = await fetchRound(round);
    if (r) return r;
    if (Date.now() + 1000 > until) return null;
    await new Promise((res) => setTimeout(res, 1000));
  }
}

const sha = (s: string) => createHash('sha256').update(s).digest();

/** Stream of uniform integers in [0, n) from a seed (rejection sampling on 32-bit chunks). */
function uniformStream(seedHex: string) {
  let counter = 0;
  let buf = Buffer.alloc(0);
  let pos = 0;
  const next32 = () => {
    if (pos + 4 > buf.length) {
      buf = sha(`${seedHex}:${counter++}`);
      pos = 0;
    }
    const v = buf.readUInt32BE(pos);
    pos += 4;
    return v;
  };
  return (n: number) => {
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) {
      const v = next32();
      if (v < limit) return v % n;
    }
  };
}

export const entrantsHash = (ids: string[]) => sha([...ids].sort().join(',')).toString('hex');

/** Deterministic draw order of all entrants. */
export function drawOrder(ids: string[], randomness: string, giveawayId: string): string[] {
  const order = Array.from(new Set(ids)).sort();
  const seed = sha(`${randomness}:${giveawayId}`).toString('hex');
  const uniform = uniformStream(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const j = uniform(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/** Daily Double roll, 1–6. */
export function diceRoll(randomness: string, giveawayId: string, place: number): number {
  const seed = sha(`${randomness}:${giveawayId}:dice:${place}`).toString('hex');
  return uniformStream(seed)(6) + 1;
}
