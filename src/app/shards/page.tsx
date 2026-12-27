'use client';

import { useEffect, useMemo, useState } from 'react';
import ProtectedRoute from '@/components/ProtectedRoute';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Gem } from 'lucide-react';
import { useApiClient } from '@/lib/api-client';
import { SHARD_EXCHANGES, goldPerShard } from '@/lib/shards';
import { SHARD_WORTH, SHARD_STACKING, SHARD_SECTIONS, SHARD_ONE_TIME } from '@/lib/shard-guide';
import { GuideSectionCard } from '@/components/guide/GuideBlocks';
import GuideTabs from '@/components/guide/GuideTabs';
import SourceOverview from './SourceOverview';
import DailyQuestChecker from './DailyQuestChecker';
import DungeonShards, { type Dungeon } from './DungeonShards';
import StoryCost from './StoryCost';
import ShardBenchmarks, { type Prefs, type PricedExchange, type ShopPrice } from './ShardBenchmarks';

const PREFS_KEY = 'shards:prefs:v1';

const DEFAULT_PREFS: Prefs = { sell: true, benchmark: 'best', prices: {} };

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

const TOC = [
  { id: 'worth', label: '💎 Value' },
  { id: 'overview', label: '📊 All sources' },
  { id: 'stacking', label: '🧭 How to stack' },
  ...[...SHARD_SECTIONS, ...SHARD_ONE_TIME].map(s => ({ id: s.id, label: `${s.emoji} ${s.title.replace(/ (contracts|boards|Temper bar|login rewards|tasks|& event quests|quests)$/i, '')}` })),
];

function ShardsPageContent() {
  const api = useApiClient();
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [livePrices, setLivePrices] = useState<Record<string, number | null>>({});
  const [shopPrices, setShopPrices] = useState<Record<string, ShopPrice | null> | null>(null);
  const [dungeons, setDungeons] = useState<Dungeon[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  useEffect(() => { setPrefs(loadPrefs()); }, []);
  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
  }, [prefs]);

  useEffect(() => {
    (async () => {
      try {
        const res = await api.get('/api/shards');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load');
        setLivePrices(data.exchangePrices ?? {});
        setShopPrices(data.shopPrices ?? {});
        setDungeons(data.dungeons ?? []);
      } catch (e) {
        setLoadErr(e instanceof Error ? e.message : 'Failed to load');
        setDungeons([]);
        setShopPrices({});
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Price per exchange: viewer override > live market > default.
  const exchanges: PricedExchange[] = useMemo(() => SHARD_EXCHANGES.map(e => {
    const override = parseFloat((prefs.prices[e.key] ?? '').replace(/[^\d.]/g, ''));
    const live = livePrices[e.key] ?? null;
    const price = override > 0 ? override : live ?? e.defaultPrice;
    const source: PricedExchange['source'] = override > 0 ? 'yours' : live ? 'live market' : 'estimate';
    return { ...e, price, source, value: goldPerShard(price, e.shards, prefs.sell) };
  }), [prefs, livePrices]);

  const shardValue = prefs.benchmark === 'best'
    ? Math.max(...exchanges.map(e => e.value))
    : exchanges.find(e => e.key === prefs.benchmark)!.value;

  const tools: Record<string, React.ReactNode> = {
    'daily-quests': <DailyQuestChecker shardValue={shardValue} />,
    dungeons: <DungeonShards dungeons={dungeons} loadErr={loadErr} shardValue={shardValue} />,
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Gem className="h-6 w-6 text-cyan-500" /> Shards</h1>
        <p className="text-sm text-muted-foreground">Every way to earn shards, what they are worth, and what is worth doing.</p>
      </div>
      <GuideTabs />

      <nav className="flex flex-wrap gap-2">
        {TOC.map(t => (
          <a key={t.id} href={`#${t.id}`} className="rounded-full border px-3 py-1 text-xs hover:bg-muted transition-colors">{t.label}</a>
        ))}
      </nav>

      {/* Value: guide text + editable calculator */}
      <GuideSectionCard section={SHARD_WORTH}>
        <ShardBenchmarks
          prefs={prefs}
          setPrefs={setPrefs}
          exchanges={exchanges}
          shardValue={shardValue}
          shopPrices={shopPrices}
        />
      </GuideSectionCard>

      <Card id="overview" className="scroll-mt-20">
        <CardHeader className="pb-3">
          <CardTitle className="text-xl"><span className="mr-2">📊</span>All sources at a glance</CardTitle>
          <CardDescription>How much each source pays, how much work it is and what it costs. Click a name for details.</CardDescription>
        </CardHeader>
        <CardContent>
          <SourceOverview shardValue={shardValue} />
        </CardContent>
      </Card>

      <GuideSectionCard section={SHARD_STACKING} />

      <h2 className="text-lg font-semibold pt-2">Repeatable sources</h2>
      {SHARD_SECTIONS.map(s => (
        <GuideSectionCard key={s.id} section={s}>{tools[s.id]}</GuideSectionCard>
      ))}

      <h2 className="text-lg font-semibold pt-2">One-time sources</h2>
      {SHARD_ONE_TIME.map(s => (
        <GuideSectionCard key={s.id} section={s}>{s.id === 'story' ? <StoryCost shardValue={shardValue} /> : null}</GuideSectionCard>
      ))}
    </div>
  );
}

export default function ShardsPage() {
  return (
    <ProtectedRoute requiredRole="MEMBER">
      <ShardsPageContent />
    </ProtectedRoute>
  );
}
