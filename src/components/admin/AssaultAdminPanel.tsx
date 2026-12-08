'use client';

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Loader2, AlertCircle, Check } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ApiClient } from '@/lib/api-client';
import GuildStatusCard, { type StatusValue } from '@/components/assault/GuildStatusCard';
import ZoneEditor, { type ZoneValue } from '@/components/assault/ZoneEditor';
import PingTimeline, { type PingStep } from '@/components/assault/PingTimeline';
import ChannelRoleMapping, { type MappingValue } from '@/components/assault/ChannelRoleMapping';
import { clampWaves, DEFAULT_WAVES, MAX_WAVES, guildMobRange } from '@/lib/assault-plan-static';

interface AssaultConfig {
  id: string;
  guild_id: string;
  active: boolean;
  launch_time_utc: string;
  zone_name: string;
  zone_id?: number;
  tracked_zone_id?: number | null;
  level_range: string;
  shrine_info: string;
  enemy_priority: { name: string; level: number; gold_per_hr: number }[];
  wave_count?: number | null;
  wave_overrides?: Record<string, number> | null;
  discord_guild_id: string | null;
  announcement_channel_id: string | null;
  member_role_id: string | null;
  staff_role_id: string | null;
  skip_date: string | null;
  paused_until: string | null;
  weekdays: number[] | null;
  season_start: string | null;
  season_end: string | null;
}

function formatCountdown(unix: number): string {
  const mins = Math.max(0, Math.round((unix * 1000 - Date.now()) / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  return d > 0 ? `in ${d}d ${h}h` : `in ${h}h ${mins % 60}m`;
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function ScheduleEditor({
  value,
  onSave,
}: {
  value: { weekdays: number[] | null; season_start: string | null; season_end: string | null };
  onSave: (patch: Partial<AssaultConfig>) => void;
}) {
  const [weekdays, setWeekdays] = useState<number[]>(value.weekdays ?? []);
  const [seasonStart, setSeasonStart] = useState(value.season_start ?? '');
  const [seasonEnd, setSeasonEnd] = useState(value.season_end ?? '');

  const toggle = (d: number) =>
    setWeekdays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));

  return (
    <div className="space-y-3">
      <div>
        <div className="text-sm font-medium mb-1">Assault weekdays (UTC)</div>
        <div className="flex gap-1 flex-wrap">
          {WEEKDAY_LABELS.map((lbl, i) => (
            <button
              key={i}
              type="button"
              onClick={() => toggle(i)}
              className={`px-3 py-1 rounded border text-sm ${
                weekdays.includes(i) ? 'bg-primary text-primary-foreground' : 'bg-background'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div className="text-xs text-muted-foreground mt-1">
          Empty = no assault days configured (schedule disabled).
        </div>
      </div>
      <div className="flex gap-3">
        <label className="text-sm flex-1">
          Season start
          <input
            type="date"
            value={seasonStart}
            onChange={(e) => setSeasonStart(e.target.value)}
            className="w-full border rounded px-2 py-1 mt-1 bg-background"
          />
        </label>
        <label className="text-sm flex-1">
          Season end
          <input
            type="date"
            value={seasonEnd}
            onChange={(e) => setSeasonEnd(e.target.value)}
            className="w-full border rounded px-2 py-1 mt-1 bg-background"
          />
        </label>
      </div>
      <Button
        onClick={() =>
          onSave({
            weekdays: weekdays.length ? weekdays : null,
            season_start: seasonStart || null,
            season_end: seasonEnd || null,
          })
        }
      >
        Save schedule
      </Button>
    </div>
  );
}

const utcDate = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);
const wavesOn = (c: Pick<AssaultConfig, 'wave_count' | 'wave_overrides'>, date: string) =>
  clampWaves(c.wave_overrides?.[date] ?? c.wave_count ?? DEFAULT_WAVES);

/** Assault length: default 1-hour waves (1–13) plus per-date overrides (user rule 2026-12-08). */
function WavesEditor({
  value,
  nextLaunch,
  onSave,
}: {
  value: Pick<AssaultConfig, 'wave_count' | 'wave_overrides'>;
  nextLaunch: number | null;
  onSave: (patch: Partial<AssaultConfig>) => void;
}) {
  const [waves, setWaves] = useState(clampWaves(value.wave_count ?? DEFAULT_WAVES));
  const [overrides, setOverrides] = useState<Record<string, number>>(value.wave_overrides ?? {});
  const [newDate, setNewDate] = useState(nextLaunch ? utcDate(nextLaunch) : '');
  const [newWaves, setNewWaves] = useState(waves);
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = Object.entries(overrides).filter(([d]) => d >= today).sort(([a], [b]) => a.localeCompare(b));

  const waveSelect = (v: number, set: (n: number) => void) => (
    <select className="border rounded px-2 py-1 bg-background text-sm" value={v} onChange={(e) => set(Number(e.target.value))}>
      {Array.from({ length: MAX_WAVES }, (_, i) => i + 1).map((n) => (
        <option key={n} value={n}>{n} {n === 1 ? 'wave' : 'waves'} ({n}h)</option>
      ))}
    </select>
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap text-sm">
        <span className="font-medium">Default length</span>
        {waveSelect(waves, setWaves)}
        <span className="text-xs text-muted-foreground">Stockpile per player ≈ {guildMobRange(waves)} mobs (3 hits → 2 hits, +10–20% flee)</span>
      </div>
      <div className="space-y-1">
        <div className="text-sm font-medium">Different length on a date (UTC launch date)</div>
        {upcoming.length === 0 && <p className="text-xs text-muted-foreground">No overrides.</p>}
        {upcoming.map(([d, n]) => (
          <div key={d} className="flex items-center gap-2 text-sm">
            <span className="font-mono w-28">{d}</span>
            <span>{n} waves</span>
            <Button size="sm" variant="ghost" onClick={() => setOverrides((o) => { const c = { ...o }; delete c[d]; return c; })}>Remove</Button>
          </div>
        ))}
        <div className="flex items-center gap-2 flex-wrap">
          <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} className="border rounded px-2 py-1 bg-background text-sm" />
          {waveSelect(newWaves, setNewWaves)}
          <Button size="sm" variant="outline" disabled={!newDate} onClick={() => setOverrides((o) => ({ ...o, [newDate]: newWaves }))}>Add</Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        End-anchored pings (assault over, early results, next-wave cards, final results) follow this. Once the assault is live, the game&apos;s own end time wins.
      </p>
      <Button
        onClick={() =>
          onSave({
            wave_count: waves,
            // Past dates are dropped on save.
            wave_overrides: Object.fromEntries(Object.entries(overrides).filter(([d]) => d >= today)),
          })
        }
      >
        Save length
      </Button>
    </div>
  );
}

function GuildPanel({ guildId, guildName, onMsg }: {
  guildId: string;
  guildName: string;
  onMsg: (type: 'success' | 'error', text: string) => void;
}) {
  const [config, setConfig] = useState<AssaultConfig | null>(null);
  const [steps, setSteps] = useState<PingStep[]>([]);
  const [loading, setLoading] = useState(true);
  const [nextLaunch, setNextLaunch] = useState<number | null>(null);

  const api = (() => {
    const c = new ApiClient();
    c.setGuildId(guildId);
    return c;
  })();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, sRes] = await Promise.all([
        api.get('/api/assault/config'),
        api.get('/api/assault/steps'),
      ]);
      const cJson = await cRes.json();
      const sJson = await sRes.json();
      if (!cRes.ok) throw new Error(cJson.error);
      if (!sRes.ok) throw new Error(sJson.error);
      setConfig(cJson.config);
      setSteps(sJson.steps);
      try {
        const pRes = await fetch('/api/assault/public');
        const pJson = await pRes.json();
        const g = (pJson.guilds ?? []).find((x: { guild_id: string }) => x.guild_id === guildId);
        setNextLaunch(g?.next_launch_unix ?? null);
      } catch { setNextLaunch(null); }
    } catch (e) {
      onMsg('error', String(e));
    } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId]);

  useEffect(() => { load(); }, [load]);

  const patchConfig = async (patch: Partial<AssaultConfig>) => {
    const res = await api.patch('/api/assault/config', patch);
    const j = await res.json();
    if (!res.ok) { onMsg('error', j.error); return; }
    setConfig(j.config);
    onMsg('success', 'Saved');
  };

  const createStep = async (s: Omit<PingStep, 'id' | 'sort_order'>) => {
    const res = await api.post('/api/assault/steps', { ...s, sort_order: (steps[steps.length - 1]?.sort_order ?? 0) + 10 });
    const j = await res.json();
    if (!res.ok) return onMsg('error', j.error);
    setSteps(prev => [...prev, j.step]);
    onMsg('success', 'Step created');
  };

  const updateStep = async (id: string, patch: Partial<PingStep>) => {
    const res = await api.patch(`/api/assault/steps/${id}`, patch);
    const j = await res.json();
    if (!res.ok) return onMsg('error', j.error);
    setSteps(prev => prev.map(s => s.id === id ? j.step : s));
  };

  const deleteStep = async (id: string) => {
    if (!confirm('Delete this step?')) return;
    const res = await api.delete(`/api/assault/steps/${id}`);
    if (!res.ok) { const j = await res.json(); return onMsg('error', j.error); }
    setSteps(prev => prev.filter(s => s.id !== id));
    onMsg('success', 'Deleted');
  };

  const reorderSteps = async (ids: string[]) => {
    const res = await api.post('/api/assault/steps/reorder', { order: ids });
    if (!res.ok) { const j = await res.json(); return onMsg('error', j.error); }
    setSteps(prev => {
      const byId = new Map(prev.map(s => [s.id, s]));
      return ids.map((id, i) => ({ ...(byId.get(id)!), sort_order: (i + 1) * 10 }));
    });
  };

  const testPing = async (id: string) => {
    const res = await api.post('/api/assault/test-ping', { step_id: id });
    const j = await res.json();
    if (!res.ok) return onMsg('error', j.error);
    onMsg('success', 'Test ping sent');
  };

  const preview = async (id: string): Promise<string> => {
    const res = await api.post('/api/assault/preview', { step_id: id });
    const j = await res.json();
    if (!res.ok) { onMsg('error', j.error); return ''; }
    return j.rendered;
  };

  if (loading) return <div className="flex items-center justify-center p-8"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  if (!config) return <p className="text-sm text-muted-foreground p-4">No assault config for this guild. Run the seed SQL first.</p>;

  const status: StatusValue = {
    active: config.active,
    launch_time_utc: config.launch_time_utc,
    skip_date: config.skip_date,
    paused_until: config.paused_until,
  };
  const zone: ZoneValue = {
    zone_id: config.tracked_zone_id ?? null,
    zone_name: config.zone_name,
    level_range: config.level_range,
    shrine_info: config.shrine_info,
    enemy_priority: config.enemy_priority ?? [],
  };
  const nextWaves = nextLaunch ? wavesOn(config, utcDate(nextLaunch)) : clampWaves(config.wave_count ?? DEFAULT_WAVES);
  const fromLaunch = (s: PingStep) => (s.anchor === 'end' ? nextWaves * 60 : 0) + s.offset_minutes;
  const mapping: MappingValue = {
    discord_guild_id: config.discord_guild_id,
    announcement_channel_id: config.announcement_channel_id,
    member_role_id: config.member_role_id,
    staff_role_id: config.staff_role_id,
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>{guildName}</CardTitle><CardDescription>Guild ID: <code>{guildId}</code></CardDescription></CardHeader>
        <CardContent><GuildStatusCard value={status} onSave={patchConfig} /></CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Next Assault</CardTitle><CardDescription>Upcoming launch and the pings that will fire for it (times in your local zone)</CardDescription></CardHeader>
        <CardContent>
          {nextLaunch == null ? (
            <p className="text-sm text-muted-foreground">No upcoming assault scheduled (check weekdays, season, pause).</p>
          ) : (
            <div className="space-y-2">
              <div className="text-lg font-semibold">
                {new Date(nextLaunch * 1000).toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                <span className="ml-2 text-sm font-normal text-muted-foreground">({formatCountdown(nextLaunch)})</span>
              </div>
              <div className="text-sm text-muted-foreground">
                {nextWaves} waves · ends {new Date((nextLaunch + nextWaves * 3600) * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
              </div>
              <ul className="text-sm space-y-1">
                {[...steps]
                  .sort((a, b) => fromLaunch(a) - fromLaunch(b))
                  .map((s) => {
                    const fireUnix = nextLaunch + fromLaunch(s) * 60;
                    return (
                      <li key={s.id} className={`flex gap-3 ${s.enabled ? '' : 'opacity-50 line-through'}`}>
                        <span className="font-mono w-40 shrink-0">
                          {new Date(fireUnix * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <span>{s.label}</span>
                      </li>
                    );
                  })}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Schedule</CardTitle><CardDescription>Assaults run on selected weekdays within the season window. Off-days skip pings.</CardDescription></CardHeader>
        <CardContent>
          <ScheduleEditor
            value={{ weekdays: config.weekdays, season_start: config.season_start, season_end: config.season_end }}
            onSave={patchConfig}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Assault Length</CardTitle><CardDescription>1-hour waves, up to {MAX_WAVES}</CardDescription></CardHeader>
        <CardContent>
          <WavesEditor
            key={`${config.wave_count}-${JSON.stringify(config.wave_overrides ?? {})}`}
            value={{ wave_count: config.wave_count, wave_overrides: config.wave_overrides }}
            nextLaunch={nextLaunch}
            onSave={patchConfig}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Location & Enemy Loadout</CardTitle></CardHeader>
        <CardContent><ZoneEditor value={zone} waves={nextWaves} onSave={patchConfig} /></CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Ping Timeline</CardTitle><CardDescription>Offsets relative to launch, or to the assault&apos;s end for &quot;end&quot; steps</CardDescription></CardHeader>
        <CardContent>
          <PingTimeline
            steps={steps}
            onCreate={createStep}
            onUpdate={updateStep}
            onDelete={deleteStep}
            onReorder={reorderSteps}
            onTest={testPing}
            onPreview={preview}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Discord Channel & Role Mapping</CardTitle></CardHeader>
        <CardContent><ChannelRoleMapping value={mapping} onSave={patchConfig} /></CardContent>
      </Card>
    </div>
  );
}

export default function AssaultManagerContent() {
  const { guilds, currentGuild } = useAuth();
  const visibleGuilds = guilds.filter(g => g.is_assault === true);
  const [activeGuildId, setActiveGuildId] = useState<string>(
    (currentGuild?.is_assault ? currentGuild.guild_id : visibleGuilds[0]?.guild_id) ?? ''
  );
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showMsg = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 4000);
  };

  useEffect(() => {
    if (visibleGuilds.length > 0 && !visibleGuilds.some(g => g.guild_id === activeGuildId)) {
      setActiveGuildId(visibleGuilds[0].guild_id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guilds]);

  if (guilds.length === 0) {
    return <p className="p-6 text-muted-foreground">No guild memberships found.</p>;
  }

  if (visibleGuilds.length === 0) {
    return <p className="p-6 text-muted-foreground">No assault guilds.</p>;
  }

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">Assault Admin</h2>
        </div>
      </div>

      {message && (
        <div className={`p-2 rounded text-sm flex items-center gap-2 ${message.type === 'success' ? 'bg-green-500/10 text-green-700' : 'bg-red-500/10 text-red-700'}`}>
          {message.type === 'success' ? <Check className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
          {message.text}
        </div>
      )}

      <Tabs value={activeGuildId} onValueChange={setActiveGuildId}>
        <TabsList>
          {visibleGuilds.map(g => (
            <TabsTrigger key={g.guild_id} value={g.guild_id}>{g.guild_name}</TabsTrigger>
          ))}
        </TabsList>
        {visibleGuilds.map(g => (
          <TabsContent key={g.guild_id} value={g.guild_id}>
            <GuildPanel guildId={g.guild_id} guildName={g.guild_name} onMsg={showMsg} />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
