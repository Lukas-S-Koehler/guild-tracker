'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { signInWithDiscord, connectDiscordLogin } from '@/lib/discord-oauth';
import { nextParam } from '@/lib/next-param';

const DiscordMark = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-current">
    <path d="M19 5.3a16 16 0 0 0-4-1.2l-.5 1a14 14 0 0 0-5 0l-.5-1a16 16 0 0 0-4 1.2C2.5 9 1.8 12.5 2.1 16a16 16 0 0 0 5 2.5l1.2-1.6a8 8 0 0 1-1.9-1c3.6 1.7 7.6 1.7 11.2 0a8 8 0 0 1-1.9 1l1.2 1.6a16 16 0 0 0 5-2.5c.3-4.1-.5-7.6-2.9-10.7ZM8.5 14.2c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm7 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z" />
  </svg>
);

/** Discord-blue button: sign in / sign up with Discord, or (mode="connect") add Discord login to this account. */
export default function DiscordLoginButton({ mode = 'signin', label }: { mode?: 'signin' | 'connect'; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    const { error: err } = mode === 'connect' ? await connectDiscordLogin() : await signInWithDiscord(nextParam('/me'));
    if (err) { setError(err.message); setBusy(false); }
  };
  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={go}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2.5 rounded-md bg-[#5865F2] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#4752C4] disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <DiscordMark />}
        {label ?? (mode === 'connect' ? 'Connect Discord login' : 'Continue with Discord')}
      </button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
