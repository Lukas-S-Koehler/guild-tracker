'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Loader2, Lock, LogIn, ArrowRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { DEEP_DIVES, loginHref, signupHref } from '@/lib/guide-access';
import GuideTabs from './GuideTabs';

/** Wrap a guide page. Public pages render for everyone; the rest prompt signed-out visitors to sign in. */
export default function GuideGate({ children, publicPage = false }: { children: React.ReactNode; publicPage?: boolean }) {
  const { user, loading } = useAuth();
  if (publicPage) return <>{children}</>;
  if (loading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!user) return <GuideLocked />;
  // Any signed-in account gets the full guide (claimed character or not).
  return <>{children}</>;
}

function GuideLocked() {
  const path = usePathname();
  const here = DEEP_DIVES.find((d) => d.href === path);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{here ? `${here.emoji} ${here.title}` : 'IdleMMO Guide'}</h1>
        {here && <p className="text-sm text-muted-foreground">{here.blurb}</p>}
      </div>
      <GuideTabs />
      <SignInPrompt next={path} />
    </div>
  );
}

/** "Sign in for the in-depth guides" card. Renders nothing for signed-in users. */
export function SignInPrompt({ next, compact = false }: { next?: string; compact?: boolean }) {
  const { user, loading } = useAuth();
  const path = usePathname();
  if (loading || user) return null;
  const target = next ?? path;

  return (
    <section className="relative overflow-hidden rounded-xl border border-crystal/30 bg-gradient-to-br from-crystal/10 via-card to-card p-5 sm:p-6 card-surface">
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-crystal/10 blur-3xl" />
      <div className="relative flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1.5 max-w-xl">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-crystal/30 bg-crystal/10 px-2.5 py-0.5 text-xs text-crystal-light">
            <Lock className="h-3 w-3" /> Members & friends of Dream
          </div>
          <h2 className="text-lg font-semibold">Sign in for the in-depth guides</h2>
          <p className="text-sm text-muted-foreground">
            The New Player Guide is open to everyone. Free account unlocks the deep dives: pet plans and stats,
            every shard source with live prices, how guilds work, plus the Combat tool.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Link href={loginHref(target)}>
            <Button className="gap-1.5"><LogIn className="h-4 w-4" /> Sign in</Button>
          </Link>
          <Link href={signupHref(target)}>
            <Button variant="outline">Create account</Button>
          </Link>
        </div>
      </div>
      {!compact && (
        <div className="relative mt-5 grid gap-2 sm:grid-cols-3">
          {DEEP_DIVES.map((d) => (
            <Link
              key={d.href}
              href={loginHref(d.href)}
              className="group flex items-start gap-3 rounded-lg border bg-background/40 p-3 transition-colors hover:border-crystal/40"
            >
              <span className="text-xl leading-none">{d.emoji}</span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {d.title} <Lock className="h-3 w-3 text-muted-foreground" />
                </span>
                <span className="block text-xs text-muted-foreground line-clamp-2">{d.blurb}</span>
              </span>
              <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
