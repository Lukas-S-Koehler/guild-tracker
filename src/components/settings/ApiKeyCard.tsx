'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Eye, EyeOff, KeyRound, Loader2 } from 'lucide-react';
import { useApiClient } from '@/lib/api-client';

/** Personal IdleMMO API key (account-based, shared across guilds). Lives on /settings. */
export default function ApiKeyCard() {
  const api = useApiClient();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    api.get('/api/member-keys')
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json();
        if (data.has_key) {
          setApiKey(data.api_key);
          setHasKey(true);
        }
      })
      .catch((err) => console.error('Failed to fetch API key:', err))
      .finally(() => setLoading(false));
  }, [api]);

  async function save() {
    setMsg(null);
    if (!apiKey.trim()) return setMsg({ tone: 'err', text: 'Enter an API key first.' });
    setSaving(true);
    try {
      const res = await api.post('/api/member-keys', { api_key: apiKey.trim() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save');
      setHasKey(true);
      setMsg({ tone: 'ok', text: 'API key saved.' });
    } catch (err) {
      setMsg({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to save' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card id="api-key" className="scroll-mt-20">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary" />
          IdleMMO API key
          {!loading && (
            hasKey
              ? <Badge variant="outline" className="ml-auto bg-green-500/10 text-green-500 border-green-500/40">configured</Badge>
              : <Badge variant="outline" className="ml-auto bg-amber-500/10 text-amber-400 border-amber-500/40">not set</Badge>
          )}
        </CardTitle>
        <CardDescription>
          Your own key, used for item price lookups, syncing your combat profile and pets, and challenge management.
          Guild fetch keys are managed by guild admins, not here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Input
                  id="api_key"
                  type={show ? 'text' : 'password'}
                  autoComplete="off"
                  placeholder="idlemmo_xxxxx…"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="h-9 pr-9 font-mono text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  title={show ? 'Hide key' : 'Show key'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <Button size="sm" className="h-9" onClick={save} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : hasKey ? 'Update key' : 'Save key'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Get a key at{' '}
              <a href="https://web.idle-mmo.com/settings/api" target="_blank" rel="noopener noreferrer" className="underline hover:text-primary">
                idle-mmo.com/settings/api
              </a>
              .
            </p>
            {msg && <p className={`text-sm ${msg.tone === 'ok' ? 'text-green-500' : 'text-red-500'}`}>{msg.text}</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
