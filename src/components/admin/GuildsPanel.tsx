'use client';

import { useState, useEffect, useCallback } from 'react';
import { REQUIREMENT_MODES, policyFromSettings, policySummary, type ExcludedMember, type ExemptRank, type RequirementMode } from '@/lib/activity-policy';
import NotJudgedPanel from '@/components/admin/NotJudgedPanel';
import { useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, UserPlus, Trash2, Shield, Crown, Users, AlertCircle, Check, RefreshCw } from 'lucide-react';
import { useApiClient } from '@/lib/api-client';
import { useAuth } from '@/contexts/AuthContext';
import { RAIDS, guildRaids } from '@/lib/raids';

/**
 * Admin → Guilds. Pick a guild, then: Settings (requirement & bank, raids & level, buildings,
 * API key), Site access (website users and their roles), Alts. Discord posts for a guild
 * (inactivity report, guild hall) live in Admin → Discord → Live messages; Discord ↔ member
 * links in Admin → Discord → Member mapping.
 */

interface GuildMember {
  user_id: string;
  display_name: string;
  role: 'MEMBER' | 'OFFICER' | 'DEPUTY' | 'LEADER';
  joined_at: string;
}

interface Guild {
  id: string;
  name: string;
  nickname: string;
  min_level: number;
  is_active: boolean;
  is_assault: boolean;
  display_order: number;
  members: GuildMember[];
  leader?: GuildMember;
  deputy?: GuildMember;
  officers: GuildMember[];
  member_count: number;
}

interface GuildSettings {
  api_key: string;
  donation_requirement: number;
  active_buildings: string[];
  requirement_period: 'daily' | 'weekly';
  weekly_donation_requirement: number;
  deposits_only: boolean;
  count_quest_contributions: boolean;
  overflow_enabled: boolean;
  overflow_limit: number;
  /** Raid keys from src/lib/raids.ts. Empty = default (raid matching min level). */
  raids: string[];
  /** Activity policy (src/lib/activity-policy.ts). */
  requirement_mode: RequirementMode;
  raid_requirement: number;
  /** Shown in the summary only; edited and saved on the Not judged tab. */
  exempt_min_rank: ExemptRank;
  activity_excluded: ExcludedMember[];
}

interface Building {
  id: string;
  name: string;
}

function Section({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3 rounded-lg border p-4 bg-muted/20">
      <div>
        <p className="text-sm font-semibold">{title}</p>
        {desc && <p className="text-xs text-muted-foreground">{desc}</p>}
      </div>
      {children}
    </div>
  );
}

function Check2({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div>
      <label className="flex items-center gap-2 cursor-pointer text-sm">
        <input type="checkbox" className="rounded" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        {label}
      </label>
      {hint && <p className="text-xs text-muted-foreground mt-0.5 ml-6">{hint}</p>}
    </div>
  );
}

/** What the active flag switches. Shown on the status block and in the confirmation. */
const ACTIVE_EFFECTS = [
  'Discord roles: Member / Staff roles of this guild are synced daily by DreamBot (added and removed from in-game positions)',
  'Shown in the guild directory and #guild-info',
  'Inactivity warnings, daily kick board and the guild inactivity report',
];

/**
 * The guild's active flag, kept out of the settings form on purpose: flipping it changes Discord roles
 * and warnings for the whole guild, so it needs its own confirmed action (type the guild tag).
 */
function GuildActiveStatus({ guild, onChanged }: { guild: Guild; onChanged: () => void }) {
  const api = useApiClient();
  const active = guild.is_active ?? true;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const tag = (guild.nickname || guild.name).trim();
  const matches = typed.trim().toLowerCase() === tag.toLowerCase();

  const close = () => { setOpen(false); setTyped(''); setErr(null); };
  const confirm = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.patch('/api/admin/guild-meta', { guild_id: guild.id, is_active: !active }, { guildId: guild.id });
      if (!res.ok) throw new Error((await res.json()).error || 'Failed to update');
      close();
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`rounded-lg border-2 p-4 ${active ? 'border-green-500/40 bg-green-500/5' : 'border-orange-500/50 bg-orange-500/10'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 font-semibold">
            <span className={`h-2.5 w-2.5 rounded-full ${active ? 'bg-green-500' : 'bg-orange-500'}`} />
            {active ? 'Active guild' : 'Inactive guild: frozen'}
          </div>
          <p className="text-sm text-muted-foreground">
            {active
              ? 'Everything below runs for this guild:'
              : 'None of this runs. Discord Member / Staff roles of this guild are left exactly as they are, so change them by hand in Discord; DreamBot will not add or remove them until the guild is active again.'}
          </p>
          {active && (
            <ul className="text-xs text-muted-foreground list-disc ml-5">
              {ACTIVE_EFFECTS.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}
        </div>
        <Button size="sm" variant={active ? 'outline' : 'default'} className={active ? 'border-orange-500/60 text-orange-500 hover:bg-orange-500/10' : ''} onClick={() => setOpen(true)}>
          {active ? 'Mark inactive…' : 'Mark active…'}
        </Button>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={close}>
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-lg border bg-background p-5 space-y-3 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <AlertCircle className={`h-5 w-5 ${active ? 'text-orange-500' : 'text-green-500'}`} />
              {active ? `Mark ${guild.name} inactive?` : `Mark ${guild.name} active again?`}
            </h3>
            {active ? (
              <div className="text-sm space-y-2">
                <p>This stops, for the whole guild:</p>
                <ul className="list-disc ml-5 text-muted-foreground">{ACTIVE_EFFECTS.map((e) => <li key={e}>{e}</li>)}</ul>
                <p className="text-muted-foreground">Discord roles of this guild are frozen as they are now. Members sync and activity data keep being collected.</p>
              </div>
            ) : (
              <div className="text-sm space-y-2">
                <p>This turns everything back on:</p>
                <ul className="list-disc ml-5 text-muted-foreground">{ACTIVE_EFFECTS.map((e) => <li key={e}>{e}</li>)}</ul>
                <p className="text-orange-500">
                  The next role sync re-applies in-game positions: every Officer / Deputy / Leader gets <b>Staff - {tag}</b> back, including people whose staff role was removed by hand while the guild was inactive.
                </p>
              </div>
            )}
            <div>
              <Label className="text-xs text-muted-foreground">Type <span className="font-mono text-foreground">{tag}</span> to confirm</Label>
              <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && matches && !busy) confirm(); if (e.key === 'Escape') close(); }} className="mt-1" />
            </div>
            {err && <p className="text-sm text-red-500">{err}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
              <Button onClick={confirm} disabled={!matches || busy} className={active ? 'bg-orange-600 hover:bg-orange-700 text-white' : ''}>
                {busy && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
                {active ? 'Mark inactive' : 'Mark active'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const numberInput = (v: string) => (v === '' ? 0 : parseInt(v) || 0);

function GuildSettingsSection({ guildId, guildName, currentMinLevel, currentIsAssault, onSaved }: {
  guildId: string; guildName: string; currentMinLevel: number; currentIsAssault: boolean; onSaved: () => void;
}) {
  const api = useApiClient();
  const { currentGuild, isSuperAdmin } = useAuth();
  const isLeaderOfThisGuild = isSuperAdmin || currentGuild?.guild_id === guildId;
  const [settings, setSettings] = useState<GuildSettings>({
    api_key: '',
    donation_requirement: 5000,
    active_buildings: [],
    requirement_period: 'daily',
    weekly_donation_requirement: 35000,
    deposits_only: false,
    count_quest_contributions: false,
    overflow_enabled: true,
    overflow_limit: 10000,
    raids: [],
    requirement_mode: 'gold',
    raid_requirement: 0,
    exempt_min_rank: 'DEPUTY',
    activity_excluded: [],
  });
  const [minLevel, setMinLevel] = useState<number>(currentMinLevel);
  const [isAssault, setIsAssault] = useState<boolean>(currentIsAssault);
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [backfillingBank, setBackfillingBank] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [keyCheck, setKeyCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [checkingKey, setCheckingKey] = useState(false);
  const [keyHint, setKeyHint] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const [configRes, buildingsRes] = await Promise.all([
          api.get('/api/config', { guildId }),
          api.get('/api/guild-buildings', { guildId }),
        ]);
        if (configRes.ok) {
          const data = await configRes.json();
          setSavedAt(data.updated_at ?? null);
          setKeyHint(data.api_key_hint ?? null);
          setSettings({
            api_key: '',
            donation_requirement: data.donation_requirement ?? 5000,
            active_buildings: data.settings?.active_buildings || [],
            requirement_period: data.settings?.requirement_period ?? 'daily',
            weekly_donation_requirement: data.settings?.weekly_donation_requirement ?? 35000,
            deposits_only: data.settings?.deposits_only ?? false,
            count_quest_contributions: data.settings?.count_quest_contributions === true,
            overflow_enabled: data.settings?.overflow_enabled ?? true,
            overflow_limit: data.settings?.overflow_limit ?? 10000,
            raids: Array.isArray(data.settings?.raids) ? data.settings.raids : [],
            requirement_mode: policyFromSettings(data.settings).mode,
            raid_requirement: policyFromSettings(data.settings).raidRequirement,
            exempt_min_rank: policyFromSettings(data.settings).exemptMinRank,
            activity_excluded: policyFromSettings(data.settings).excluded,
          });
        }
        if (buildingsRes.ok) {
          const data = await buildingsRes.json();
          setBuildings(Array.isArray(data) ? data : []);
        }
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [api, guildId]);

  // Errors stay until the next action, so a refused save is not missed.
  const showMsg = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    if (type === 'success') setTimeout(() => setMessage((m) => (m?.text === text ? null : m)), 4000);
  };

  const handleCheckKey = async () => {
    setCheckingKey(true);
    setKeyCheck(null);
    try {
      const res = await api.post('/api/config/check-key', { api_key: settings.api_key }, { guildId });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Check failed');
      const who = data.character ? ` (character ${data.character}${data.keyName ? `, key "${data.keyName}"` : ''})` : '';
      setKeyCheck(data.ok
        ? { ok: true, text: `Key works${who}.${data.saved ? '' : ' Not saved yet, press Save.'}` }
        : { ok: false, text: data.reason });
    } catch (err) {
      setKeyCheck({ ok: false, text: err instanceof Error ? err.message : 'Check failed' });
    } finally {
      setCheckingKey(false);
    }
  };
  const set = <K extends keyof GuildSettings>(k: K, v: GuildSettings[K]) => setSettings((prev) => ({ ...prev, [k]: v }));

  const handleSave = async () => {
    setSaving(true);
    try {
      const [configRes, metaRes] = await Promise.all([
        api.post('/api/config', {
          guild_name: guildName,
          guild_id: guildId,
          api_key: settings.api_key.replace(/\s+/g, ''), // empty = keep the saved key
          donation_requirement: settings.donation_requirement,
          // Merged server-side into the existing settings, so keys not sent here are kept.
          settings: {
            donation_requirement: settings.donation_requirement,
            active_buildings: settings.active_buildings,
            requirement_period: settings.requirement_period,
            weekly_donation_requirement: settings.weekly_donation_requirement,
            deposits_only: settings.deposits_only,
            count_quest_contributions: settings.count_quest_contributions,
            overflow_enabled: settings.overflow_enabled,
            overflow_limit: settings.overflow_limit,
            raids: settings.raids,
            requirement_mode: settings.requirement_mode,
            raid_requirement: settings.raid_requirement,
          },
        }, { guildId }),
        // is_active is NOT saved here: it has its own confirmed toggle (GuildActiveStatus).
        api.patch('/api/admin/guild-meta', { guild_id: guildId, min_level: minLevel, is_assault: isAssault }, { guildId }),
      ]);
      const configData = await configRes.json();
      if (!configRes.ok) throw new Error(configData.error || 'Failed to save config');
      if (!metaRes.ok) throw new Error((await metaRes.json()).error || 'Failed to save guild meta');
      if (configData.updated_at) setSavedAt(configData.updated_at);
      setKeyHint(configData.api_key_hint ?? null);
      set('api_key', '');
      showMsg('success', configData.key_owner ? `Settings saved. New key checked: character ${configData.key_owner}.` : 'Settings saved');
      onSaved();
    } catch (err) {
      showMsg('error', err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncMembers = async () => {
    setSyncing(true);
    try {
      const res = await api.post('/api/members/sync', {}, { guildId });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed');
      showMsg('success', `Synced ${data.synced} members`);
    } catch (err) {
      showMsg('error', err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleBackfillBank = async () => {
    setBackfillingBank(true);
    try {
      const res = await api.post('/api/admin/backfill-bank', { guild_id: guildId }, { guildId });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backfill failed');
      const r = data.results?.[0];
      showMsg('success', `Bank backfilled: ${r?.logsUpdated ?? 0} logs updated across ${r?.members ?? 0} members`);
    } catch (err) {
      showMsg('error', err instanceof Error ? err.message : 'Backfill failed');
    } finally {
      setBackfillingBank(false);
    }
  };

  const toggleBuilding = (id: string) =>
    set('active_buildings', settings.active_buildings.includes(id) ? settings.active_buildings.filter((b) => b !== id) : [...settings.active_buildings, id]);

  if (loading) {
    return <div className="py-4 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;
  }

  const weekly = settings.requirement_period === 'weekly';

  return (
    <div className="space-y-4">
      {/* Two independent columns (not grid rows): the tall Activity policy on the left, the short
          sections stacked on the right, so no row stretches and leaves empty space. */}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Section title="Activity policy" desc="What members must do. The daily check (11:48 UTC), warnings and the activity grid all use these rules.">
          <div className="rounded-md border border-crystal/20 bg-crystal/5 px-3 py-2 text-xs text-muted-foreground space-y-0.5">
            {policySummary(policyFromSettings(settings, settings.donation_requirement)).map((l) => <p key={l}>{l}</p>)}
          </div>
          <div className="flex gap-4">
            {(['daily', 'weekly'] as const).map((p) => (
              <label key={p} className="flex items-center gap-1.5 text-sm cursor-pointer">
                <input type="radio" name={`period-${guildId}`} checked={settings.requirement_period === p} onChange={() => set('requirement_period', p)} />
                {p === 'daily' ? 'Daily' : 'Weekly'}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-4">
            <div>
              <Label className="text-xs text-muted-foreground">Members must reach</Label>
              <select
                value={settings.requirement_mode}
                onChange={(e) => set('requirement_mode', e.target.value as RequirementMode)}
                className="mt-1 block h-9 rounded-md border bg-background px-2 text-sm"
              >
                {REQUIREMENT_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </div>
            {settings.requirement_mode !== 'gold' && (
              <div>
                <Label className="text-xs text-muted-foreground">Raid minimum (per {weekly ? 'week' : 'day'})</Label>
                <Input type="number" min={0} value={settings.raid_requirement} onChange={(e) => set('raid_requirement', numberInput(e.target.value))} className="mt-1 w-28" />
              </div>
            )}
          </div>
          {settings.requirement_mode !== 'gold' && settings.raid_requirement <= 0 && (
            <p className="text-xs text-amber-400">Set a raid minimum above 0, or the raid part is off{settings.requirement_mode === 'raids' ? ' and nobody can fall short' : ''}.</p>
          )}
          <div className={`flex flex-wrap gap-4 ${settings.requirement_mode === 'raids' ? 'opacity-50' : ''}`}>
            <div>
              <Label className="text-xs text-muted-foreground">Daily requirement (gold)</Label>
              <Input type="number" value={settings.donation_requirement} onChange={(e) => set('donation_requirement', numberInput(e.target.value))} className="mt-1 w-36" />
            </div>
            {weekly && (
              <div>
                <Label className="text-xs text-muted-foreground">Weekly requirement (gold)</Label>
                <Input type="number" value={settings.weekly_donation_requirement} onChange={(e) => set('weekly_donation_requirement', numberInput(e.target.value))} className="mt-1 w-36" />
              </div>
            )}
          </div>
          {weekly && <Check2 checked={settings.deposits_only} onChange={(v) => set('deposits_only', v)} label="Stockpile deposits only (no challenge donations)" />}
          <Check2
            checked={settings.count_quest_contributions}
            onChange={(v) => set('count_quest_contributions', v)}
            label="Count guild quest hand-ins"
            hint="Off (default): only stockpile deposits and challenges count; leaders fill quests from the stockpile. Items used from the stockpile never count."
          />
          <Check2
            checked={settings.overflow_enabled}
            onChange={(v) => set('overflow_enabled', v)}
            label="Overflow bank"
            hint="Gold above the requirement is banked and covers later shortfalls."
          />
          {settings.overflow_enabled && (
            <div className="flex flex-wrap items-end gap-3 ml-6">
              <div>
                <Label className="text-xs text-muted-foreground">Bank limit (gold)</Label>
                <Input type="number" min={0} value={settings.overflow_limit} onChange={(e) => set('overflow_limit', numberInput(e.target.value))} className="mt-1 w-36" />
              </div>
              <Button size="sm" variant="outline" onClick={handleBackfillBank} disabled={backfillingBank}>
                {backfillingBank && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                Backfill bank history
              </Button>
            </div>
          )}
        </Section>

        <div className="space-y-4">
          <Section title="Raids & level" desc="Shown on the guild directory, guild pages and the raid schedule.">
            <div>
              <Label className="text-xs text-muted-foreground">Min combat level (CL)</Label>
              <Input type="number" value={minLevel} onChange={(e) => setMinLevel(parseInt(e.target.value) || 0)} className="mt-1 w-36" />
            </div>
            <Check2 checked={isAssault} onChange={setIsAssault} label="Assault guild" hint="Runs no raids; shows on the Assault pages." />
            {!isAssault && (
              <div>
                <Label className="text-xs text-muted-foreground">Raids this guild runs</Label>
                <div className="mt-1 grid sm:grid-cols-2 gap-x-4 gap-y-1">
                  {RAIDS.map((r) => (
                    <label key={r.key} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        className="rounded"
                        checked={settings.raids.includes(r.key)}
                        onChange={(e) => set('raids', e.target.checked ? [...settings.raids, r.key] : settings.raids.filter((k) => k !== r.key))}
                      />
                      <span>CL {r.min_cl}</span>
                      <span className="text-xs text-muted-foreground">{r.name}</span>
                    </label>
                  ))}
                </div>
                {settings.raids.length === 0 && (
                  <p className="text-xs text-muted-foreground mt-1">
                    None ticked: defaults to {guildRaids(null, minLevel)[0] ? `the CL ${guildRaids(null, minLevel)[0].min_cl} raid` : 'nothing (no raid matches the min CL)'}.
                  </p>
                )}
              </div>
            )}
          </Section>

          <Section title="Buildings" desc="Active buildings decide which deposits count and feed the guild hall post.">
            {buildings.length ? (
              <div className="grid grid-cols-2 gap-2">
                {buildings.map((b) => (
                  <label key={b.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" className="rounded" checked={settings.active_buildings.includes(b.id)} onChange={() => toggleBuilding(b.id)} />
                    {b.name}
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No buildings defined.</p>
            )}
          </Section>

          {isLeaderOfThisGuild && (
            <Section title="IdleMMO API key" desc="Used for the daily activity fetch, member sync and the guild hall post. Leader only.">
              {/* Plain text field, empty by default: a prefilled password field let phones autofill a
                  saved password or append the paste to the hidden old key, so new keys never took. */}
              <div className="flex gap-2">
                <Input
                  type="text"
                  name="idlemmo-api-key"
                  value={settings.api_key}
                  onChange={(e) => { set('api_key', e.target.value); setKeyCheck(null); }}
                  placeholder={keyHint ? `Saved key ${keyHint}. Paste a new one to replace it` : 'Paste API key...'}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-1p-ignore
                  data-lpignore="true"
                  data-form-type="other"
                  className="font-mono text-xs"
                />
                <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    onClick={async () => {
                      try {
                        const t = (await navigator.clipboard.readText()).replace(/\s+/g, '');
                        if (t) { set('api_key', t); setKeyCheck(null); }
                      } catch { /* no clipboard access: long-press paste still works */ }
                    }}
                  >
                    Paste
                  </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {keyHint ? <>Leave empty to keep the saved key ({keyHint}). </> : null}
                Create the key in IdleMMO while playing the guild leader or an officer of this guild.
                {savedAt && <> Settings last saved {new Date(savedAt).toLocaleString()}.</>}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={handleCheckKey} disabled={checkingKey || (!settings.api_key && !keyHint)}>
                  {checkingKey ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <Check className="h-3 w-3 mr-1" />}
                  Test key
                </Button>
                <Button size="sm" variant="outline" onClick={handleSyncMembers} disabled={syncing}>
                  {syncing ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <RefreshCw className="h-3 w-3 mr-1" />}
                  Sync members now
                </Button>
              </div>
              {keyCheck && (
                <p className={`text-xs flex items-start gap-1.5 ${keyCheck.ok ? 'text-green-500' : 'text-destructive'}`}>
                  {keyCheck.ok ? <Check className="h-3.5 w-3.5 mt-px shrink-0" /> : <AlertCircle className="h-3.5 w-3.5 mt-px shrink-0" />}
                  {keyCheck.text}
                </p>
              )}
            </Section>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={handleSave} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
          Save settings
        </Button>
        {message && (
          <span className={`text-sm flex items-center gap-1.5 ${message.type === 'success' ? 'text-green-500' : 'text-destructive'}`}>
            {message.type === 'success' ? <Check className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
            {message.text}
          </span>
        )}
        <span className="text-xs text-muted-foreground">Inactivity report and guild hall channels: Admin → Discord → Live messages.</span>
      </div>
    </div>
  );
}

interface GuildMemberDiscord {
  id: string;
  ign: string;
  discord_id: string | null;
  discord_username: string | null;
}


interface AltInfo {
  id: string;
  member_id: string;
  alt_ign: string;
  alt_hashed_id: string;
  alt_member_id: string | null;
  fetched_at: string;
  source?: 'sync' | 'manual';
  alt_member?: { ign: string; current_guild_id: string };
}

function AltCharactersSection({ guildId }: { guildId: string }) {
  const api = useApiClient();
  const [alts, setAlts] = useState<AltInfo[]>([]);
  const [members, setMembers] = useState<GuildMemberDiscord[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [promoting, setPromoting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [altRes, memberRes] = await Promise.all([
        api.get('/api/members/alts', { guildId }),
        api.get('/api/members/list', { guildId }),
      ]);
      if (altRes.ok) setAlts(await altRes.json());
      if (memberRes.ok) {
        const d = await memberRes.json();
        setMembers(Array.isArray(d) ? d : []);
      }
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, [api, guildId]);

  useEffect(() => { load(); }, [load]);

  const handleSyncAlts = async () => {
    setSyncing(true);
    setMessage(null);
    try {
      const res = await api.post('/api/members/alts', {}, { guildId });
      const data = await res.json();
      if (res.ok) {
        setMessage(`Synced: ${data.processed} processed, ${data.alts_found} alts found${data.errors?.length ? `, ${data.errors.length} errors` : ''}`);
        await load();
      } else {
        setMessage(data.error || 'Sync failed');
      }
    } catch { setMessage('Network error'); }
    finally { setSyncing(false); }
  };

  const handleMakeMain = async (memberId: string, ign: string) => {
    if (!confirm(`Make ${ign} the main of its account? Rewrites alt rows as manual (locked).`)) return;
    setPromoting(memberId);
    try {
      const res = await api.post('/api/members/alts/set-main', { member_id: memberId }, { guildId });
      const data = await res.json();
      if (res.ok) {
        setMessage(`👑 ${ign} promoted — ${data.rows_written} rows rewritten (${data.account_size} chars)`);
        await load();
      } else {
        setMessage(data.error || 'Failed');
      }
    } catch { setMessage('Network error'); }
    finally { setPromoting(null); }
  };

  const handleBackfillHashedIds = async () => {
    setBackfilling(true);
    setMessage(null);
    try {
      const res = await api.post('/api/admin/backfill-hashed-ids', {}, { guildId });
      const data = await res.json();
      if (res.ok) {
        setMessage(`Backfilled ${data.updated} hashed IDs out of ${data.total_members} members`);
      } else {
        setMessage(data.error || 'Backfill failed');
      }
    } catch { setMessage('Network error'); }
    finally { setBackfilling(false); }
  };

  const memberMap = new Map(members.map(m => [m.id, m]));
  const altsByMember = new Map<string, AltInfo[]>();
  for (const alt of alts) {
    const arr = altsByMember.get(alt.member_id) ?? [];
    arr.push(alt);
    altsByMember.set(alt.member_id, arr);
  }

  const membersWithAlts = members.filter(m => altsByMember.has(m.id));
  const membersWithHashedId = members.filter(m => !!(m as unknown as { hashed_id: string | null }).hashed_id).length;

  if (loading) return <div className="py-2 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3 p-4 border rounded-lg bg-muted/30">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h3 className="font-semibold text-sm">Alt Characters</h3>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={handleBackfillHashedIds} disabled={backfilling} className="h-7 text-xs">
            {backfilling ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
            Backfill Hashed IDs
          </Button>
          <Button size="sm" variant="outline" onClick={handleSyncAlts} disabled={syncing} className="h-7 text-xs">
            {syncing ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <RefreshCw className="h-3 w-3 mr-1" />}
            Sync Alts
          </Button>
        </div>
      </div>
      {message && <p className="text-xs text-muted-foreground">{message}</p>}
      <div className="flex items-center gap-2 flex-wrap">
        {membersWithHashedId === members.length ? (
          <span className="inline-flex items-center gap-1 text-xs text-green-500 font-medium">
            <Check className="h-3 w-3" /> Setup complete
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-amber-500 font-medium">
            <AlertCircle className="h-3 w-3" /> {members.length - membersWithHashedId} member{members.length - membersWithHashedId !== 1 ? 's' : ''} missing hashed ID
          </span>
        )}
        <span className="text-xs text-muted-foreground">·</span>
        <span className="text-xs text-muted-foreground">{membersWithAlts.length} with known alts</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Alts auto-link via shared Discord ID + API sync. Click 👑 on an alt to make it the main of its account (locks rows as manual).
      </p>

      {membersWithAlts.length > 0 && (
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {membersWithAlts.map(m => {
            const memberAlts = altsByMember.get(m.id) ?? [];
            return (
              <div key={m.id} className="text-xs flex items-start gap-2">
                <span className="font-medium w-24 shrink-0 truncate inline-flex items-center gap-1">
                  <Crown className="h-3 w-3 text-yellow-500 shrink-0" /> {m.ign}
                </span>
                <div className="flex flex-wrap gap-1 flex-1">
                  {memberAlts.map(a => {
                    const altMember = a.alt_member_id ? memberMap.get(a.alt_member_id) : null;
                    const isManual = a.source === 'manual';
                    return (
                      <span
                        key={a.id}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${
                          isManual
                            ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                            : altMember
                              ? 'bg-blue-500/20 text-blue-400'
                              : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {a.alt_ign}
                        {altMember ? ' ✓' : ''}
                        {isManual && <span className="opacity-70">·locked</span>}
                        {altMember && (
                          <button
                            onClick={() => handleMakeMain(altMember.id, a.alt_ign)}
                            disabled={promoting === altMember.id}
                            className="ml-0.5 text-yellow-500 hover:text-yellow-400"
                            title={`Make ${a.alt_ign} the main of this account`}
                          >
                            {promoting === altMember.id ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Crown className="h-2.5 w-2.5" />}
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function AdminPageContent() {
  const api = useApiClient();
  const { isSuperAdmin } = useAuth();
  const [guilds, setGuilds] = useState<Guild[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Deep links: /admin?tab=guilds&guild=<id>&view=settings|not-judged|access|alts (activity page uses them).
  const params = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(params.get('guild'));
  const [view, setView] = useState<string>(params.get('view') ?? 'settings');

  // Add user form state
  const [addingToGuild, setAddingToGuild] = useState<string | null>(null);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState<'MEMBER' | 'OFFICER' | 'DEPUTY' | 'LEADER'>('MEMBER');
  const [submitting, setSubmitting] = useState(false);
  const [userSuggestions, setUserSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (!addingToGuild) {
      setUserSuggestions([]);
      return;
    }
    const q = newUserEmail.trim();
    if (q.includes('@')) {
      setUserSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await api.get(`/api/admin/search-users?q=${encodeURIComponent(q)}`);
        if (!res.ok) return;
        const data = await res.json();
        setUserSuggestions(Array.isArray(data.usernames) ? data.usernames : []);
      } catch {
        // ignore
      }
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(t);
    };
  }, [api, addingToGuild, newUserEmail]);

  const fetchGuilds = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/admin/all-guilds');
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to fetch guilds');
      }
      const data = await res.json();
      const list: Guild[] = Array.isArray(data) ? data : [];
      setGuilds(list);
      setSelectedId((cur) => (cur && list.some((g) => g.id === cur) ? cur : (list.find((g) => g.is_active ?? true) ?? list[0])?.id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load guilds');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    fetchGuilds();
  }, [fetchGuilds]);

  const handleAddUser = async (guildId: string) => {
    const identifier = newUserEmail.trim();
    if (!identifier) {
      setError('Please enter an email address or username');
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);

    const isEmail = identifier.includes('@');

    try {
      const res = await api.post('/api/admin/guild-users', {
        ...(isEmail ? { email: identifier } : { username: identifier }),
        role: newUserRole,
        target_guild_id: guildId,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add user');

      setSuccess(`Successfully added ${identifier} to guild`);
      setNewUserEmail('');
      setNewUserRole('MEMBER');
      setAddingToGuild(null);
      await fetchGuilds();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add user');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateRole = async (guildId: string, userId: string, newRole: 'MEMBER' | 'OFFICER' | 'DEPUTY' | 'LEADER') => {
    setError(null);
    setSuccess(null);
    try {
      const res = await api.patch('/api/admin/guild-users', {
        user_id: userId,
        role: newRole,
        target_guild_id: guildId,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update role');
      setSuccess('Role updated successfully');
      await fetchGuilds();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role');
    }
  };

  const handleRemoveUser = async (guildId: string, userId: string, name: string) => {
    if (!confirm(`Remove ${name} from this guild?`)) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await api.delete(`/api/admin/guild-users?user_id=${userId}&target_guild_id=${guildId}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to remove user');
      setSuccess(`Removed ${name} from guild`);
      await fetchGuilds();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove user');
    }
  };

  const getRoleIcon = (role: string) => {
    switch (role) {
      case 'LEADER': return <Crown className="h-4 w-4 text-yellow-500" />;
      case 'DEPUTY': return <Shield className="h-4 w-4 text-purple-500" />;
      case 'OFFICER': return <Shield className="h-4 w-4 text-blue-500" />;
      default: return <Users className="h-4 w-4 text-gray-500" />;
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const guild = guilds.find((g) => g.id === selectedId) ?? null;
  const active = guilds.filter((g) => g.is_active ?? true);
  const inactive = guilds.filter((g) => !(g.is_active ?? true));

  const chip = (g: Guild) => (
    <Button
      key={g.id}
      size="sm"
      variant={g.id === selectedId ? 'default' : 'outline'}
      className={!(g.is_active ?? true) && g.id !== selectedId ? 'opacity-60' : ''}
      onClick={() => { setSelectedId(g.id); setAddingToGuild(null); }}
      title={g.name}
    >
      <span className="font-mono">{g.nickname}</span>
    </Button>
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {active.map(chip)}
          {inactive.length > 0 && <span className="text-xs text-muted-foreground ml-2">Inactive:</span>}
          {inactive.map(chip)}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-destructive/10 text-destructive rounded-lg text-sm">
          <AlertCircle className="h-4 w-4" />
          {error}
        </div>
      )}
      {success && (
        <div className="flex items-center gap-2 p-3 bg-green-500/10 text-green-500 rounded-lg text-sm">
          <Check className="h-4 w-4" />
          {success}
        </div>
      )}

      {guild && (
        <Card key={guild.id}>
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center gap-2">
              {guild.name}
              <span className="font-mono text-crystal">{guild.nickname}</span>
              <span className="text-xs text-muted-foreground font-normal">ID {guild.id}</span>
              {!(guild.is_active ?? true) && <Badge variant="outline" className="text-orange-500 border-orange-500/50">Inactive</Badge>}
              {guild.is_assault && <Badge variant="outline">Assault</Badge>}
            </CardTitle>
            <CardDescription className="flex flex-wrap gap-x-4 gap-y-1">
              <span>CL {guild.min_level}+</span>
              <span className="inline-flex items-center gap-1"><Crown className="h-3 w-3 text-yellow-500" />{guild.leader?.display_name ?? 'no leader'}</span>
              {guild.deputy && <span className="inline-flex items-center gap-1"><Shield className="h-3 w-3 text-purple-500" />{guild.deputy.display_name}</span>}
              <span>{guild.member_count} site user{guild.member_count !== 1 ? 's' : ''}</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <GuildActiveStatus guild={guild} onChanged={fetchGuilds} />
            <Tabs value={view} onValueChange={setView}>
              <TabsList>
                <TabsTrigger value="settings">Settings</TabsTrigger>
                <TabsTrigger value="not-judged">Not judged</TabsTrigger>
                <TabsTrigger value="access">Site access ({guild.members.length})</TabsTrigger>
                <TabsTrigger value="alts">Alts</TabsTrigger>
              </TabsList>

              <TabsContent value="settings" className="pt-3">
                <GuildSettingsSection
                  guildId={guild.id}
                  guildName={guild.name}
                  currentMinLevel={guild.min_level}
                  currentIsAssault={guild.is_assault ?? false}
                  onSaved={fetchGuilds}
                />
              </TabsContent>

              <TabsContent value="not-judged" className="pt-3">
                <NotJudgedPanel guildId={guild.id} />
              </TabsContent>

              <TabsContent value="access" className="pt-3 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="text-xs text-muted-foreground max-w-xl">
                    Who can use this guild&apos;s staff tools on the website. <b>Leader</b>: everything incl. settings and API key ·
                    {' '}<b>Deputy</b>: settings, activity fetches, challenges, reports · <b>Officer</b>: activity fetches, challenges, reports ·
                    {' '}<b>Member</b>: member pages. Roles from claimed characters are added automatically.
                  </p>
                  <Button size="sm" variant="outline" onClick={() => setAddingToGuild(addingToGuild === guild.id ? null : guild.id)}>
                    <UserPlus className="h-4 w-4 mr-2" />
                    Add user
                  </Button>
                </div>

                {addingToGuild === guild.id && (
                  <div className="p-4 border rounded-lg bg-muted/40">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="md:col-span-2">
                        <Label htmlFor={`email-${guild.id}`}>Email or username</Label>
                        <Input
                          id={`email-${guild.id}`}
                          type="text"
                          placeholder="user@example.com or username"
                          value={newUserEmail}
                          onChange={(e) => setNewUserEmail(e.target.value)}
                          disabled={submitting}
                          list={`user-suggestions-${guild.id}`}
                          autoComplete="off"
                        />
                        <datalist id={`user-suggestions-${guild.id}`}>
                          {userSuggestions.map((name) => <option key={name} value={name} />)}
                        </datalist>
                      </div>
                      <div>
                        <Label htmlFor={`role-${guild.id}`}>Role</Label>
                        <Select value={newUserRole} onValueChange={(value) => setNewUserRole(value as typeof newUserRole)} disabled={submitting}>
                          <SelectTrigger id={`role-${guild.id}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="MEMBER">Member</SelectItem>
                            <SelectItem value="OFFICER">Officer</SelectItem>
                            <SelectItem value="DEPUTY">Deputy</SelectItem>
                            {isSuperAdmin && <SelectItem value="LEADER">Leader</SelectItem>}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="flex gap-2 mt-3">
                      <Button size="sm" onClick={() => handleAddUser(guild.id)} disabled={submitting}>
                        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => { setAddingToGuild(null); setNewUserEmail(''); }}>Cancel</Button>
                    </div>
                  </div>
                )}

                {guild.members.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No website users in this guild.</p>
                ) : (
                  <div className="divide-y rounded-lg border">
                    {guild.members.map((member) => {
                      // Hierarchy: leaders manage deputies and below; leaders and the super admin only by the super admin.
                      // The API enforces it too (it also knows who the super admin is).
                      const locked = !isSuperAdmin && member.role === 'LEADER';
                      return (
                      <div key={member.user_id} className="flex items-center justify-between gap-3 px-3 py-2">
                        <p className="font-medium text-sm truncate">{member.display_name}</p>
                        {locked ? (
                          <span className="flex items-center gap-2 text-sm text-muted-foreground">{getRoleIcon(member.role)} Leader</span>
                        ) : (
                        <div className="flex items-center gap-2">
                          <Select value={member.role} onValueChange={(value) => handleUpdateRole(guild.id, member.user_id, value as GuildMember['role'])}>
                            <SelectTrigger className="w-[140px] h-8">
                              <div className="flex items-center gap-2">
                                {getRoleIcon(member.role)}
                                <SelectValue />
                              </div>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="MEMBER">Member</SelectItem>
                              <SelectItem value="OFFICER">Officer</SelectItem>
                              <SelectItem value="DEPUTY">Deputy</SelectItem>
                              {isSuperAdmin && <SelectItem value="LEADER">Leader</SelectItem>}
                            </SelectContent>
                          </Select>
                          <Button variant="ghost" size="sm" onClick={() => handleRemoveUser(guild.id, member.user_id, member.display_name)}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="alts" className="pt-3">
                <AltCharactersSection guildId={guild.id} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
