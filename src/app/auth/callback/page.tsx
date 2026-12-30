'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { nextParam } from '@/lib/next-param';

interface LinkResult {
  linked?: boolean;
  discord_username?: string;
  claim?: { ign: string; status: 'approved' | 'pending'; auto: boolean } | null;
  conflict?: string;
  error?: string;
}

/** Return from Discord OAuth: finish the session, link Discord + auto-claim, then go on. */
function CallbackContent() {
  const params = useSearchParams();
  const router = useRouter();
  const { refreshAccount } = useAuth();
  const [state, setState] = useState<'working' | 'done' | 'error'>('working');
  const [result, setResult] = useState<LinkResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);
  const next = nextParam('/me');

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    (async () => {
      const oauthError = params.get('error_description') ?? params.get('error');
      if (oauthError) { setError(oauthError); setState('error'); return; }
      const code = params.get('code');
      if (code) {
        // The browser client may already have exchanged it (detectSessionInUrl); only fail without a session.
        const { error: exErr } = await supabase.auth.exchangeCodeForSession(code);
        const { data } = await supabase.auth.getSession();
        if (exErr && !data.session) { setError(exErr.message); setState('error'); return; }
      }
      try {
        const res = await fetch('/api/account/discord-oauth', { method: 'POST' });
        const body: LinkResult = await res.json();
        setResult(body);
        await refreshAccount();
        // Nothing to tell (no new claim, no conflict): go straight on.
        if (body.linked && !body.claim?.auto && !body.conflict) { router.replace(next); return; }
        setState(body.error ? 'error' : 'done');
        if (body.error) setError(body.error);
      } catch {
        setError('Could not link your Discord. You are signed in; try /claim in Discord.');
        setState('error');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="mx-auto max-w-md py-12">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {state === 'working' && <Loader2 className="h-5 w-5 animate-spin" />}
            {state === 'done' && <CheckCircle2 className="h-5 w-5 text-emerald-500" />}
            {state === 'error' && <XCircle className="h-5 w-5 text-destructive" />}
            {state === 'working' ? 'Signing you in…' : state === 'done' ? 'Discord connected' : 'Something went wrong'}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {state === 'done' && result && (
            <>
              {result.discord_username && <p>Linked to <b>{result.discord_username}</b>.</p>}
              {result.claim?.auto && <p className="text-emerald-500">Staff had already matched your Discord to <b>{result.claim.ign}</b>, so it&apos;s claimed and approved.</p>}
              {result.conflict && <p className="text-amber-500">{result.conflict}</p>}
              {!result.linked && <p className="text-muted-foreground">You&apos;re signed in. Run /claim in Discord to link your characters.</p>}
            </>
          )}
          {state === 'error' && <p className="text-destructive">{error}</p>}
          {state !== 'working' && (
            <div className="flex gap-2">
              <Button onClick={() => router.replace(next)}>Continue</Button>
              <Button variant="outline" asChild><Link href="/settings">Account</Link></Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense fallback={<div className="flex justify-center p-12"><Loader2 className="h-6 w-6 animate-spin" /></div>}>
      <CallbackContent />
    </Suspense>
  );
}
