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
  /** This Discord belongs to an existing email account; the accidental new account was removed. */
  existing_account?: boolean;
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
        if (body.existing_account) {
          await supabase.auth.signOut();
          setState('done');
          return;
        }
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
            {state === 'working' ? 'Signing you in…' : result?.existing_account ? 'You already have an account' : state === 'done' ? 'Discord connected' : 'Something went wrong'}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {state === 'done' && result?.existing_account && (
            <>
              <p>This Discord is already linked to your site account, which signs in with email.</p>
              <p className="text-muted-foreground">Sign in with your email once, then press <b>Add Discord login</b> on your account page. After that, &ldquo;Continue with Discord&rdquo; works.</p>
              <Button asChild><Link href="/login?next=/account">Sign in with email</Link></Button>
            </>
          )}
          {state === 'done' && result && !result.existing_account && (
            <>
              {result.discord_username && <p>Linked to <b>{result.discord_username}</b>.</p>}
              {result.claim?.auto && <p className="text-emerald-500">Staff had already matched your Discord to <b>{result.claim.ign}</b>, so it&apos;s claimed and approved.</p>}
              {result.conflict && <p className="text-amber-500">{result.conflict}</p>}
              {!result.linked && <p className="text-muted-foreground">You&apos;re signed in. Run /claim in Discord to link your characters.</p>}
            </>
          )}
          {state === 'error' && <p className="text-destructive">{error}</p>}
          {state !== 'working' && !result?.existing_account && (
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
