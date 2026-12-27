'use client';

import ProtectedRoute from '@/components/ProtectedRoute';
import { Castle } from 'lucide-react';
import { shortTitle } from '@/lib/game-guide';
import { GUILD_GUIDE_SECTIONS } from '@/lib/guild-guide';
import { GuideSectionCard } from '@/components/guide/GuideBlocks';
import GuideTabs from '@/components/guide/GuideTabs';

function GuildGuideContent() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Castle className="h-6 w-6 text-primary" />
          Guild Guide
          <span className="rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground">Draft</span>
        </h1>
        <p className="text-sm text-muted-foreground">
          Everything a guild offers, what counts for your daily, and what matters most.
        </p>
      </div>
      <GuideTabs />

      <nav className="flex flex-wrap gap-2">
        {GUILD_GUIDE_SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className="rounded-full border px-3 py-1 text-xs hover:bg-muted transition-colors"
          >
            {s.emoji} {shortTitle(s)}
          </a>
        ))}
      </nav>

      {GUILD_GUIDE_SECTIONS.map((s) => (
        <GuideSectionCard key={s.id} section={s} />
      ))}
    </div>
  );
}

export default function GuildGuidePage() {
  return (
    <ProtectedRoute requiredRole="MEMBER">
      <GuildGuideContent />
    </ProtectedRoute>
  );
}
