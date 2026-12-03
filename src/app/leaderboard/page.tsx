'use client';

import Link from 'next/link';
import { profilePath } from '@/lib/profile-path';
import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2, Copy, Check } from 'lucide-react';
import { formatGold, getRankEmoji, formatLeaderboard, copyToClipboard } from '@/lib/utils';
import { useApiClient } from '@/lib/api-client';
import { SkillBoard } from '@/components/leaderboard/skill-board';
import { AssaultBoard } from '@/components/leaderboard/assault-board';
import { NetworkBoard, ViewToggle, prettyClass, useNetworkBoards, type BoardView, type NetworkBoardKey } from '@/components/leaderboard/network-boards';

type Period = 'week' | 'month' | 'all';
type Filter = 'all' | 'non-locked' | 'locked';
type Board = 'activity' | 'skills' | 'assault' | NetworkBoardKey;

interface Guild {
  id: string;
  name: string;
  nickname: string;
  min_level: number;
}

interface LeaderboardEntry {
  id: string;
  ign: string;
  class?: string | null;
  guild_nickname: string;
  guild_name: string;
  current_guild_id: string;
  total_raids: number;
  total_gold: number;
  activity_score: number;
  days_active: number;
  alt_count?: number;
  alt_igns?: string[];
  alt_locked_count?: number;
  is_alt?: boolean;
  main_ign?: string | null;
}

export default function LeaderboardPage() {
  return (
    <Suspense fallback={null}>
      <LeaderboardInner />
    </Suspense>
  );
}

function LeaderboardInner() {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [guilds, setGuilds] = useState<Guild[]>([]);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<Period>('week');
  const [guildFilter, setGuildFilter] = useState<string>('all');
  const [filter, setFilter] = useState<Filter>('all');
  // Account (main + alts merged) is the default view; Character ranks every character on its own.
  const [view, setView] = useState<BoardView>('account');
  const merged = view === 'account';
  const [copied, setCopied] = useState(false);
  // ?board=<key> picks the tab (nav's Assault → Leaderboard, profile skills cards); tab clicks update it.
  const router = useRouter();
  const searchParams = useSearchParams();
  const board = (searchParams.get('board') as Board | null) ?? 'pass';
  const setBoard = (b: Board) => router.replace(b === 'pass' ? '/leaderboard' : `/leaderboard?board=${b}`, { scroll: false });
  const [classFilter, setClassFilter] = useState<string>('all');
  const api = useApiClient();
  const network = useNetworkBoards();

  // Fetch guilds list on mount
  useEffect(() => {
    async function fetchGuilds() {
      try {
        const res = await api.get('/api/guilds');
        const data = await res.json();
        setGuilds(Array.isArray(data) ? data : []);
      } catch (error) {
        console.error('Failed to fetch guilds:', error);
      }
    }
    fetchGuilds();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Only the Activity tab uses this board; don't load it behind the Dream Pass tab.
    if (board !== 'activity') return;
    async function fetchLeaderboard() {
      setLoading(true);
      try {
        const params = new URLSearchParams({ period, merged: String(merged), filter });
        if (guildFilter !== 'all') params.set('guild', guildFilter);
        if (classFilter !== 'all') params.set('class', classFilter);
        const res = await api.get(`/api/leaderboard?${params}`);
        const data = await res.json();
        setEntries(Array.isArray(data) ? data : []);
      } catch (error) {
        console.error('Failed to fetch leaderboard:', error);
        setEntries([]);
      } finally {
        setLoading(false);
      }
    }
    fetchLeaderboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, period, guildFilter, merged, filter, classFilter]);

  const handleCopy = async () => {
    const periodLabel = period === 'week' ? 'This Week' : period === 'month' ? 'This Month' : 'All Time';
    const filterLabel = filter === 'locked' ? 'Market-Locked' : filter === 'non-locked' ? 'Non-Locked' : null;
    let guildLabel: string | null = null;
    if (guildFilter !== 'all') {
      const g = guilds.find((x) => x.id === guildFilter);
      if (g) guildLabel = g.nickname ? `${g.nickname} - ${g.name}` : g.name;
    }
    const classLabel = classFilter !== 'all' ? prettyClass(classFilter) : null;
    const combinedLabel = [filterLabel, classLabel, guildLabel].filter(Boolean).join(' · ') || null;
    const text = formatLeaderboard(entries, periodLabel, combinedLabel);
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">🏆 Leaderboard</h1>
        <p className="text-muted-foreground">
          Rankings across every Dream guild
        </p>
      </div>

      <Tabs value={board} onValueChange={(v) => setBoard(v as Board)}>
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="pass">🎟️ Dream Pass</TabsTrigger>
          <TabsTrigger value="assault">⚔️ Assault</TabsTrigger>
          <TabsTrigger value="activity">🏆 Activity</TabsTrigger>
          <TabsTrigger value="discord">💬 Discord level</TabsTrigger>
          <TabsTrigger value="streak">🔥 Streak</TabsTrigger>
          <TabsTrigger value="best_streak">🏔️ Longest streak</TabsTrigger>
          <TabsTrigger value="improved">📈 Most improved</TabsTrigger>
          <TabsTrigger value="dream_xp">🌌 Dream XP</TabsTrigger>
          <TabsTrigger value="skills">📊 Skills</TabsTrigger>
        </TabsList>
      </Tabs>

      {board === 'skills' ? (
        <SkillBoard />
      ) : board === 'assault' ? (
        <AssaultBoard />
      ) : board !== 'activity' ? (
        <NetworkBoard board={board} data={network.data} error={network.error} view={view} onViewChange={setView} />
      ) : (
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <CardTitle>Activity Rankings</CardTitle>
              <CardDescription>Score = (Raids × 1,000) + Total Gold (donations + deposits)</CardDescription>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Tabs value={period} onValueChange={(v) => setPeriod(v as Period)}>
                <TabsList>
                  <TabsTrigger value="week">Week</TabsTrigger>
                  <TabsTrigger value="month">Month</TabsTrigger>
                  <TabsTrigger value="all">All Time</TabsTrigger>
                </TabsList>
              </Tabs>

              <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
                <TabsList>
                  <TabsTrigger value="all">All</TabsTrigger>
                  <TabsTrigger value="non-locked">Non-Locked</TabsTrigger>
                  <TabsTrigger value="locked">⛓ Market-Locked</TabsTrigger>
                </TabsList>
              </Tabs>

              <Select value={guildFilter} onValueChange={setGuildFilter}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue placeholder="All Guilds" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Guilds</SelectItem>
                  {guilds.map((guild) => (
                    <SelectItem key={guild.id} value={guild.id}>
                      {guild.nickname} - {guild.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={classFilter} onValueChange={setClassFilter}>
                <SelectTrigger className="w-[150px]">
                  <SelectValue placeholder="All classes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All classes</SelectItem>
                  {(network.data?.classes ?? []).map((c) => (
                    <SelectItem key={c} value={c}>
                      {prettyClass(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <ViewToggle view={view} onChange={setView} />

              <Button variant="outline" size="sm" onClick={handleCopy} disabled={entries.length === 0}>
                {copied ? <Check className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
                {copied ? 'Copied!' : 'Copy'}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : entries.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">
              No activity data yet. Process some activity logs first!
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="text-left text-muted-foreground text-sm border-b">
                    <th className="pb-3 w-16">Rank</th>
                    <th className="pb-3">Member</th>
                    <th className="pb-3">Guild</th>
                    <th className="pb-3 text-right">Raids</th>
                    <th className="pb-3 text-right">Gold</th>
                    <th className="pb-3 text-right">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry, index) => {
                    const rank = index + 1;
                    return (
                      <tr key={entry.id} className={`border-b last:border-0 ${rank <= 3 ? 'bg-muted/30' : ''}`}>
                        <td className="py-3">
                          <span className="text-lg">{getRankEmoji(rank)}</span>
                        </td>
                        <td className="py-3">
                          <div>
                            <Link href={profilePath(entry.ign)} className="font-medium hover:underline underline-offset-4">{entry.ign}</Link>
                            {entry.class && ['banished', 'cursed'].includes(entry.class.toLowerCase()) ? (
                              <span
                                className="ml-1.5 text-xs text-amber-400"
                                title={`Market-locked class: ${entry.class}`}
                              >
                                ⛓ {entry.class}
                              </span>
                            ) : entry.class ? (
                              <span className="ml-1.5 text-xs text-muted-foreground">{prettyClass(entry.class)}</span>
                            ) : null}
                            {merged && entry.alt_count && entry.alt_count > 0 ? (
                              <span
                                className="ml-1.5 text-xs text-blue-400"
                                title={`Alts: ${entry.alt_igns?.join(', ')}`}
                              >
                                +{entry.alt_count} alt{entry.alt_count > 1 ? 's' : ''}
                                {entry.alt_locked_count && entry.alt_locked_count > 0
                                  ? ` (${entry.alt_locked_count} market-locked)`
                                  : ''}
                              </span>
                            ) : null}
                            {!merged && entry.is_alt && entry.main_ign ? (
                              <span className="ml-1.5 text-xs text-muted-foreground">
                                alt of {entry.main_ign}
                              </span>
                            ) : null}
                            <div className="text-xs text-muted-foreground">
                              {entry.days_active}d active
                            </div>
                          </div>
                        </td>
                        <td className="py-3">
                          <span className="font-mono text-sm font-bold text-primary">
                            {entry.guild_nickname || '-'}
                          </span>
                        </td>
                        <td className="py-3 text-right font-mono">{entry.total_raids}</td>
                        <td className="py-3 text-right font-mono">{formatGold(entry.total_gold)}</td>
                        <td className="py-3 text-right font-bold text-lg">{formatGold(entry.activity_score)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      )}
    </div>
  );
}
