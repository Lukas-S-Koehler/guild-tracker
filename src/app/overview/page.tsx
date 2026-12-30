'use client';

import { Suspense, useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Loader2, Check, AlertCircle, RefreshCw, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApiClient } from '@/lib/api-client';
import { useAuth } from '@/contexts/AuthContext';
import ProtectedRoute from '@/components/ProtectedRoute';
import ActivityGrid, { type WarningRow } from '@/components/activity/ActivityGrid';
import DayDetail from '@/components/activity/DayDetail';
import MemberFilter from '@/components/activity/MemberFilter';
import ItemsTab from '@/components/activity/ItemsTab';
import HistoryTab from '@/components/activity/HistoryTab';
import HallTab from '@/components/activity/HallTab';
import CronCountdown from '@/components/CronCountdown';
import { RANGES, parseRange, type RangeKey } from '@/lib/activity-range';
import type { ActivityPolicy } from '@/lib/activity-policy';
import { overlayBank, type Column, type GridMember, type ItemImages } from '@/lib/activity-grid';
import type { OverviewResponse } from '@/app/api/overview/route';

interface GuildStatus {
  id: string;
  name: string;
  nickname: string;
  last_fetched_at: string | null;
}

interface GridData {
  range: RangeKey;
  start: string;
  today: string;
  policy: ActivityPolicy;
  images: ItemImages;
  members: GridMember[];
}

const TABS = [
  { id: 'activity', label: 'Activity' },
  { id: 'items', label: 'Items' },
  { id: 'history', label: 'History' },
  { id: 'hall', label: 'Guild hall' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const RANGE_LABEL: Record<RangeKey, string> = { '7d': '7d', '14d': '14d', '30d': '30d', all: 'All' };

function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function OverviewPageContent() {
  const { currentGuild, guilds, hasRole, isSuperAdmin, myCharacters, myGuildIds } = useAuth();
  const mine = useMemo(() => new Set(myCharacters.map((c) => c.member_id)), [myCharacters]);
  const api = useApiClient();
  const router = useRouter();
  const params = useSearchParams();

  const tab: TabId = (TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'activity') as TabId;
  const range = parseRange(params.get('range'));

  const [allGuilds, setAllGuilds] = useState<GuildStatus[]>([]);
  const [selectedGuildId, setSelectedGuildId] = useState<string | null>(params.get('guild'));
  const [grid, setGrid] = useState<GridData | null>(null);
  const [warnings, setWarnings] = useState<Map<string, WarningRow>>(new Map());
  const [banks, setBanks] = useState<Map<string, number>>(new Map());
  const [summary, setSummary] = useState<OverviewResponse['summary'] | null>(null);
  const [autoWarning, setAutoWarning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [filter, setFilter] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<{ member: GridMember; col: Column } | null>(null);

  // Staff rights follow the guild being viewed, not the one picked in the header.
  const roleHere = guilds.find((g) => g.guild_id === selectedGuildId)?.role;
  const isOfficer = isSuperAdmin || (roleHere ? ['OFFICER', 'DEPUTY', 'LEADER'].includes(roleHere) : hasRole('OFFICER'));
  const isLeader = isSuperAdmin || roleHere === 'LEADER';

  const setParam = (key: string, value: string) => {
    const q = new URLSearchParams(params.toString());
    q.set(key, value);
    router.replace(`/overview?${q.toString()}`, { scroll: false });
  };

  const refreshGuildStatus = useCallback(() => {
    api.get('/api/guilds/status').then((r) => (r.ok ? r.json() : [])).then((data: GuildStatus[]) => {
      if (!Array.isArray(data) || data.length === 0) return;
      setAllGuilds(data);
      setSelectedGuildId((cur) => (cur && data.some((g) => g.id === cur) ? cur : (data.find((g) => g.id === currentGuild?.guild_id) ?? data[0]!).id));
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentGuild?.guild_id]);

  useEffect(() => {
    refreshGuildStatus();
    const onFocus = () => { if (document.visibilityState === 'visible') refreshGuildStatus(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [refreshGuildStatus]);

  const loadGrid = useCallback(async (guildId: string, r: RangeKey) => {
    setLoading(true);
    setError(null);
    try {
      // Warnings + banks come from the overview check (same rules as the daily warnings).
      const [gridRes, overviewRes] = await Promise.all([
        api.get(`/api/guild-activity/grid?range=${r}`, { guildId }),
        api.get('/api/overview', { guildId }),
      ]);
      const data = await gridRes.json();
      if (!gridRes.ok) throw new Error(data.error || 'Failed to load activity');
      const ov: OverviewResponse | null = overviewRes.ok ? await overviewRes.json() : null;
      // Bank coverage from the overview check (no-log days, shared alt bank) goes into the cells.
      setGrid({ ...data, members: overlayBank(data.members, ov) });
      setWarnings(new Map((ov?.members ?? []).map((m) => [m.id, { id: m.id, warning_level: m.warning_level, days_inactive: m.days_inactive }])));
      setBanks(new Map((ov?.members ?? []).filter((m) => ov?.config.overflow_enabled).map((m) => [m.id, m.combined_bank_balance])));
      setSummary(ov?.summary ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load activity');
      setGrid(null);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (selectedGuildId) loadGrid(selectedGuildId, range);
  }, [selectedGuildId, range, loadGrid]);

  // A new guild has other members: drop the filter.
  useEffect(() => { setFilter(new Set()); }, [selectedGuildId]);

  const handleFetchNow = async () => {
    if (!selectedGuildId) return;
    setFetching(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await api.post('/api/admin/trigger-fetch', {}, { guildId: selectedGuildId });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Fetch failed');
      setSuccess(`Fetched ${data.stored} events, processed ${data.processed} logs.`);
      refreshGuildStatus();
      loadGrid(selectedGuildId, range);
      setTimeout(() => setSuccess(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fetch failed. Check server logs.');
    } finally {
      setFetching(false);
    }
  };

  const handleForceWarn = async () => {
    if (!selectedGuildId) return;
    if (!window.confirm('Send warnings to all inactive members of this guild now? The daily check already does this automatically.')) return;
    setAutoWarning(true);
    try {
      const res = await api.post('/api/cron/auto-warn', {}, { guildId: selectedGuildId });
      if (!res.ok) throw new Error((await res.json()).error || 'Auto-warn failed');
      setSuccess('Warnings sent.');
      loadGrid(selectedGuildId, range);
      setTimeout(() => setSuccess(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-warn failed');
    } finally {
      setAutoWarning(false);
    }
  };

  const selectedGuild = allGuilds.find((g) => g.id === selectedGuildId);
  const members = useMemo(() => grid?.members ?? [], [grid]);
  const shown = useMemo(() => (filter.size ? members.filter((m) => filter.has(m.id)) : members), [members, filter]);
  // Items/History filter by every character of the picked accounts.
  const filterIds = useMemo(() => (filter.size ? shown.flatMap((m) => [m.id, ...m.alts.map((a) => a.id)]) : []), [filter, shown]);
  const filterNames = useMemo(() => (filter.size ? shown.flatMap((m) => [m.ign, ...m.alts.map((a) => a.ign)]) : []), [filter, shown]);

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">Guild activity</h1>
            {allGuilds.length > 1 && (
              <Select value={selectedGuildId ?? undefined} onValueChange={(v) => { setSelectedGuildId(v); setParam('guild', v); }}>
                <SelectTrigger className="h-9 w-auto min-w-[190px] text-base font-semibold">
                  <SelectValue placeholder="Guild" />
                </SelectTrigger>
                <SelectContent>
                  {allGuilds.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      <span className="flex items-center gap-2">
                        {g.name}
                        {myGuildIds.has(g.id) && <span className="rounded bg-crystal/15 px-1.5 text-[10px] text-crystal">yours</span>}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>From the IdleMMO guild log{selectedGuild ? ` · last fetch ${timeAgo(selectedGuild.last_fetched_at)}` : ''}</span>
            <CronCountdown />
          </div>
          {summary && (summary.warn1 + summary.warn2 + summary.kick > 0) && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {summary.warn1 > 0 && <span className="rounded border border-yellow-500/40 bg-yellow-500/10 px-2 py-0.5 text-yellow-400">Warning 1 · {summary.warn1}</span>}
              {summary.warn2 > 0 && <span className="rounded border border-orange-500/40 bg-orange-500/10 px-2 py-0.5 text-orange-400">Warning 2 · {summary.warn2}</span>}
              {summary.kick > 0 && <span className="rounded border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-red-400">Kick notice · {summary.kick}</span>}
            </div>
          )}
        </div>
        {isOfficer && (
          <div className="flex flex-wrap gap-2">
            {isLeader && selectedGuildId && (
              <Button variant="outline" asChild>
                <Link href={`/admin?tab=guilds&guild=${selectedGuildId}&view=not-judged`}><Settings2 className="h-4 w-4 mr-2" />Not judged</Link>
              </Button>
            )}
            <Button variant="outline" onClick={handleForceWarn} disabled={autoWarning || !selectedGuildId}>
              {autoWarning ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}Warn now
            </Button>
            <Button variant="outline" onClick={handleFetchNow} disabled={fetching || !selectedGuildId}>
              {fetching ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Fetching...</> : <><RefreshCw className="h-4 w-4 mr-2" />Fetch now</>}
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-destructive/10 text-destructive rounded-lg text-sm">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />{error}
        </div>
      )}
      {success && (
        <div className="flex items-center gap-2 p-3 bg-green-500/10 text-green-600 rounded-lg text-sm">
          <Check className="h-4 w-4 flex-shrink-0" />{success}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-6 border-b overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setParam('tab', t.id)}
            className={`-mb-px border-b-2 pb-2 text-sm font-medium whitespace-nowrap transition-colors ${tab === t.id ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filter + range (not used by the live guild hall) */}
      {tab !== 'hall' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MemberFilter members={members} selected={filter} onChange={setFilter} />
          <div className="inline-flex rounded-md border p-0.5">
            {RANGES.map((r) => (
              <button
                key={r}
                onClick={() => setParam('range', r)}
                className={`px-3 py-1 text-sm rounded-sm transition-colors ${range === r ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {RANGE_LABEL[r]}
              </button>
            ))}
          </div>
        </div>
      )}

      {selectedGuildId && tab === 'activity' && (
        loading && !grid ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : grid ? (
          <div className={loading ? 'opacity-60 transition-opacity' : ''}>
            <ActivityGrid
              guildName={selectedGuild?.name ?? 'guild'}
              range={grid.range}
              start={grid.start}
              today={grid.today}
              policy={grid.policy}
              images={grid.images}
              members={shown}
              warnings={warnings}
              banks={banks}
              mine={mine}
              settingsHref={isLeader ? `/admin?tab=guilds&guild=${selectedGuildId}` : null}
              onCellClick={(member, col) => setDetail({ member, col })}
            />
          </div>
        ) : null
      )}
      {selectedGuildId && tab === 'items' && <ItemsTab guildId={selectedGuildId} range={range} memberIds={filterIds} />}
      {selectedGuildId && tab === 'history' && <HistoryTab guildId={selectedGuildId} range={range} names={filterNames} />}
      {selectedGuildId && tab === 'hall' && <HallTab guildId={selectedGuildId} />}

      {detail && selectedGuildId && grid && (
        <DayDetail guildId={selectedGuildId} member={detail.member} col={detail.col} policy={grid.policy} images={grid.images} onClose={() => setDetail(null)} />
      )}
    </div>
  );
}

export default function OverviewPage() {
  return (
    <ProtectedRoute requiredRole="MEMBER">
      <Suspense fallback={<div className="flex justify-center p-12"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>}>
        <OverviewPageContent />
      </Suspense>
    </ProtectedRoute>
  );
}
