'use client';

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Loader2, Trash2, Plus, AlertCircle, Check, Pencil, X, Clock } from 'lucide-react';
import { RAID_TZ_SHORT, DST_NOTICE_DAYS, addDays, changeName, daysUntil, nextClockChange, nextOccurrence, reminderET, shiftPhrase, utcHHMMFor } from '@/lib/raid-time';
import { useAuth } from '@/contexts/AuthContext';

interface RaidReminder {
  id: string;
  name: string;
  time_utc: string;
  /** US Eastern wall-clock time; null only before database/raid-reminders-dst.sql ran. */
  time_local?: string | null;
  timezone?: string | null;
  discord_channel_id: string;
  message: string;
  role_ping_id: string | null;
  enabled: boolean;
  days_of_week: number[] | null;
  created_at: string;
  updated_at: string;
}

// Times are US Eastern server time (wall clock). Raids follow US daylight saving, so the
// ET time never moves and the UTC time shifts 1 h twice a year (the cron converts daily).
const etOf = (r: RaidReminder) => reminderET(r);
const yourTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const yourDay = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

function DstBanner({ reminders }: { reminders: RaidReminder[] }) {
  const now = Date.now();
  const c = nextClockChange(now);
  if (!c) return null;
  const days = daysUntil(c.at, now);
  const soon = days <= 30;
  const before = addDays(c.date, -1);
  const after = addDays(c.date, 1);
  const rows = reminders.filter(r => r.enabled).map(r => ({ r, et: etOf(r) })).sort((a, b) => a.et.localeCompare(b.et));
  return (
    <div className={`rounded-lg border p-3 text-sm space-y-2 ${soon ? 'border-amber-500/40 bg-amber-500/10' : 'bg-muted/30'}`}>
      <div className="flex items-start gap-2">
        <Clock className={`h-4 w-4 mt-0.5 shrink-0 ${soon ? 'text-amber-500' : 'text-muted-foreground'}`} />
        <div className="space-y-1">
          <div className="font-medium">
            {changeName(c)} on {yourDay(c.at)} ({days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`})
          </div>
          <div className="text-xs text-muted-foreground">
            Raids and pings stay at the same {RAID_TZ_SHORT} server time, so in UTC they move <b>{shiftPhrase(c)}</b>.
            Nothing to change here: the switch is automatic. Players see a heads-up on raid pings, in <code>/raid</code> and in the #raid-pings schedule from {DST_NOTICE_DAYS} days before,
            and leadership gets a Discord post (Discord → Live messages → <i>Raid clock change heads-up</i>, bind it to #leadership-chat).
          </div>
        </div>
      </div>
      {soon && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-muted-foreground">
              <tr className="text-left">
                <th className="py-1 pr-3 font-medium">Reminder</th>
                <th className="py-1 pr-3 font-medium">{RAID_TZ_SHORT}</th>
                <th className="py-1 pr-3 font-medium">UTC before → after</th>
                <th className="py-1 font-medium">Your time after</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ r, et }) => (
                <tr key={r.id} className="border-t border-border/50">
                  <td className="py-1 pr-3">{r.name}</td>
                  <td className="py-1 pr-3 font-mono">{et}</td>
                  <td className="py-1 pr-3 font-mono">{utcHHMMFor(et, before)} → {utcHHMMFor(et, after)}</td>
                  <td className="py-1 font-mono">{yourTime(nextOccurrence(et, { from: c.at }))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function DayPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const toggle = (d: number) => {
    onChange(value.includes(d) ? value.filter(x => x !== d) : [...value, d].sort());
  };
  return (
    <div className="flex flex-wrap gap-1">
      {DAY_LABELS.map((label, d) => {
        const on = value.includes(d);
        return (
          <button
            key={d}
            type="button"
            onClick={() => toggle(d)}
            className={`text-xs px-2 py-1 rounded border ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-muted'}`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export default function RaidRemindersContent() {
  const { isSuperAdmin, loading: authLoading } = useAuth();
  const [reminders, setReminders] = useState<RaidReminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create form state
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [formName, setFormName] = useState('');
  const [formTime, setFormTime] = useState('');
  const [formChannelId, setFormChannelId] = useState('');
  const [formMessage, setFormMessage] = useState('');
  const [formRoleId, setFormRoleId] = useState('');
  const [formDays, setFormDays] = useState<number[]>([]);

  // Edit state (per-row)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editChannelId, setEditChannelId] = useState('');
  const [editMessage, setEditMessage] = useState('');
  const [editRoleId, setEditRoleId] = useState('');
  const [editDays, setEditDays] = useState<number[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  const startEdit = (r: RaidReminder) => {
    setEditingId(r.id);
    setEditName(r.name);
    setEditTime(etOf(r));
    setEditChannelId(r.discord_channel_id);
    setEditMessage(r.message);
    setEditRoleId(r.role_ping_id ?? '');
    setEditDays(r.days_of_week && r.days_of_week.length > 0 ? r.days_of_week : []);
  };

  const cancelEdit = () => setEditingId(null);

  const saveEdit = async () => {
    if (!editingId) return;
    if (!editName || !editTime || !editChannelId || !editMessage) {
      showMsg('error', 'Fill name, time, channel ID, message');
      return;
    }
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/raid-reminders/${editingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName,
          time_local: editTime,
          discord_channel_id: editChannelId,
          message: editMessage,
          role_ping_id: editRoleId || null,
          days_of_week: editDays.length === 0 ? null : editDays,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? 'Save failed');
      showMsg('success', 'Saved');
      setEditingId(null);
      await load();
    } catch (e) {
      showMsg('error', String(e));
    } finally {
      setSavingEdit(false);
    }
  };

  const showMsg = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 4000);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/raid-reminders', { cache: 'no-store' });
      if (!res.ok) throw new Error((await res.json()).error ?? 'Failed to load');
      const list = (await res.json()) as RaidReminder[];
      setReminders(list.sort((a, b) => etOf(a).localeCompare(etOf(b))));
    } catch (e) {
      showMsg('error', String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (isSuperAdmin) load(); }, [isSuperAdmin, load]);

  const resetForm = () => {
    setFormName(''); setFormTime(''); setFormChannelId('');
    setFormMessage(''); setFormRoleId(''); setFormDays([]);
  };

  const handleCreate = async () => {
    if (!formName || !formTime || !formChannelId || !formMessage) {
      showMsg('error', 'Fill name, time, channel ID, message');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/raid-reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formName,
          time_local: formTime,
          discord_channel_id: formChannelId,
          message: formMessage,
          role_ping_id: formRoleId || null,
          days_of_week: formDays.length === 0 ? null : formDays,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? 'Failed');
      showMsg('success', 'Reminder created');
      resetForm();
      setShowForm(false);
      await load();
    } catch (e) {
      showMsg('error', String(e));
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (r: RaidReminder) => {
    const res = await fetch(`/api/raid-reminders/${r.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !r.enabled }),
    });
    if (!res.ok) { showMsg('error', (await res.json()).error ?? 'Toggle failed'); return; }
    await load();
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this reminder?')) return;
    const res = await fetch(`/api/raid-reminders/${id}`, { method: 'DELETE' });
    if (!res.ok) { showMsg('error', (await res.json()).error ?? 'Delete failed'); return; }
    showMsg('success', 'Deleted');
    await load();
  };

  if (authLoading) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  }

  if (!isSuperAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center space-y-2">
          <h2 className="text-lg font-semibold">Access Denied</h2>
          <p className="text-muted-foreground">Super admin only.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-semibold">Raid Reminders</h2>
          <p className="text-sm text-muted-foreground">Minute-precise Discord pings via Supabase pg_cron. Times are US Eastern server time ({RAID_TZ_SHORT}) and follow US daylight saving automatically.</p>
        </div>
        <Button onClick={() => setShowForm(v => !v)} size="sm">
          <Plus className="h-4 w-4 mr-1" /> {showForm ? 'Cancel' : 'New'}
        </Button>
      </div>

      {message && (
        <div className={`flex items-start gap-2 p-2 rounded text-sm ${message.type === 'success' ? 'bg-green-500/10 text-green-600' : 'bg-destructive/10 text-destructive'}`}>
          {message.type === 'success' ? <Check className="h-3 w-3 mt-0.5" /> : <AlertCircle className="h-3 w-3 mt-0.5" />}
          {message.text}
        </div>
      )}

      <DstBanner reminders={reminders} />

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">New reminder</CardTitle>
            <CardDescription className="text-xs">Time is US Eastern server time ({RAID_TZ_SHORT}), same as the game. The UTC time shifts with daylight saving on its own.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="rr-name">Name</Label>
                <Input id="rr-name" value={formName} onChange={e => setFormName(e.target.value)} placeholder="Monday raid" />
              </div>
              <div>
                <Label htmlFor="rr-time">Time ({RAID_TZ_SHORT}, server time)</Label>
                <Input id="rr-time" type="time" value={formTime} onChange={e => setFormTime(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="rr-channel">Discord channel ID</Label>
                <Input id="rr-channel" value={formChannelId} onChange={e => setFormChannelId(e.target.value)} placeholder="123456789012345678" />
              </div>
              <div>
                <Label htmlFor="rr-role">Role ping ID (optional)</Label>
                <Input id="rr-role" value={formRoleId} onChange={e => setFormRoleId(e.target.value)} placeholder="123456789012345678" />
              </div>
            </div>
            <div>
              <Label>Days ({RAID_TZ_SHORT}). Leave empty = every day.</Label>
              <DayPicker value={formDays} onChange={setFormDays} />
            </div>
            <div>
              <Label htmlFor="rr-msg">Message</Label>
              <Textarea id="rr-msg" value={formMessage} onChange={e => setFormMessage(e.target.value)} rows={3} placeholder="Raid starting in 15 minutes!" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => { resetForm(); setShowForm(false); }}>Cancel</Button>
              <Button size="sm" onClick={handleCreate} disabled={creating}>
                {creating && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                Create
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Reminders ({reminders.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : reminders.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">No reminders yet.</p>
          ) : (
            <div className="space-y-2">
              {reminders.map(r => editingId === r.id ? (
                <div key={r.id} className="p-3 border rounded-lg space-y-3 bg-muted/30">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor={`edit-name-${r.id}`}>Name</Label>
                      <Input id={`edit-name-${r.id}`} value={editName} onChange={e => setEditName(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor={`edit-time-${r.id}`}>Time ({RAID_TZ_SHORT}, server time)</Label>
                      <Input id={`edit-time-${r.id}`} type="time" value={editTime} onChange={e => setEditTime(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor={`edit-channel-${r.id}`}>Discord channel ID</Label>
                      <Input id={`edit-channel-${r.id}`} value={editChannelId} onChange={e => setEditChannelId(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor={`edit-role-${r.id}`}>Role ping ID (optional)</Label>
                      <Input id={`edit-role-${r.id}`} value={editRoleId} onChange={e => setEditRoleId(e.target.value)} />
                    </div>
                  </div>
                  <div>
                    <Label>Days ({RAID_TZ_SHORT}). Leave empty = every day.</Label>
                    <DayPicker value={editDays} onChange={setEditDays} />
                  </div>
                  <div>
                    <Label htmlFor={`edit-msg-${r.id}`}>Message</Label>
                    <Textarea id={`edit-msg-${r.id}`} value={editMessage} onChange={e => setEditMessage(e.target.value)} rows={3} />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={cancelEdit}>
                      <X className="h-3 w-3 mr-1" /> Cancel
                    </Button>
                    <Button size="sm" onClick={saveEdit} disabled={savingEdit}>
                      {savingEdit && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                      Save
                    </Button>
                  </div>
                </div>
              ) : (
                <div key={r.id} className="flex items-center gap-3 p-3 border rounded-lg">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium truncate">{r.name}</span>
                      {r.enabled
                        ? <Badge variant="outline" className="text-xs bg-green-500/10 text-green-600 border-green-500/30">ON</Badge>
                        : <Badge variant="outline" className="text-xs bg-muted text-muted-foreground">OFF</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      <span className="font-mono font-medium text-foreground">{etOf(r)}</span> {RAID_TZ_SHORT}
                      <span className="mx-1">·</span>
                      <span className="font-mono">{utcHHMMFor(etOf(r))}</span> UTC today
                      <span className="mx-1">·</span>
                      <span className="font-mono">{yourTime(nextOccurrence(etOf(r)))}</span> your time
                      <span className="mx-1">·</span>
                      <span>
                        {r.days_of_week && r.days_of_week.length > 0
                          ? r.days_of_week.map(d => DAY_LABELS[d]).join(' ')
                          : 'daily'}
                      </span>
                      <span className="mx-1">·</span>
                      channel <span className="font-mono">{r.discord_channel_id}</span>
                      {r.role_ping_id && <><span className="mx-1">·</span>role <span className="font-mono">{r.role_ping_id}</span></>}
                    </div>
                    <div className="text-xs mt-1 whitespace-pre-wrap">{r.message}</div>
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <Button size="sm" variant="outline" onClick={() => startEdit(r)}>
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => handleToggle(r)}>
                      {r.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => handleDelete(r.id)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
