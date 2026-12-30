'use client';

// Shared renderer for guide content (GuideSection / GuideBlock from src/lib/game-guide.ts).
// Used by /guide and /shards so both read and copy to Discord the same way.

import { Fragment, useState, type ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Check, Copy, ExternalLink, Info, Lightbulb, AlertTriangle, Link2 } from 'lucide-react';
import { GUIDE_SITE_URL, sectionToDiscord, subAnchor, type GuideBlock, type GuideSection } from '@/lib/game-guide';

// Minimal inline markdown: **bold**, *italic*, [label](url), `code`.
export function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={k++} className="text-foreground font-semibold">{m[1]}</strong>);
    else if (m[2]) out.push(<em key={k++}>{m[2]}</em>);
    else if (m[5]) out.push(<code key={k++} className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">{m[5]}</code>);
    else out.push(<GuideLink key={k++} label={m[3]} url={m[4]} />);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

function GuideLink({ label, url }: { label: string; url: string }) {
  const external = /^https?:/.test(url);
  const href = url;
  return (
    <a
      href={href}
      target={external || url.endsWith('.html') ? '_blank' : undefined}
      rel="noopener noreferrer"
      className="text-primary underline-offset-4 hover:underline inline-flex items-center gap-0.5"
    >
      {label}
      {external && <ExternalLink className="h-3 w-3" />}
    </a>
  );
}

const CALLOUT_STYLE = {
  tip: { icon: Lightbulb, cls: 'border-emerald-500/40 bg-emerald-500/5', iconCls: 'text-emerald-500' },
  warn: { icon: AlertTriangle, cls: 'border-amber-500/40 bg-amber-500/5', iconCls: 'text-amber-500' },
  info: { icon: Info, cls: 'border-sky-500/40 bg-sky-500/5', iconCls: 'text-sky-500' },
} as const;

/** Small "copy link to this spot" button. */
export function CopyLink({ id, className = '' }: { id: string; className?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    const url = `${window.location.origin}${window.location.pathname}#${id}`;
    history.replaceState(null, '', `#${id}`);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* clipboard blocked: the address bar still has the link */
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <button
      type="button"
      onClick={copy}
      title="Copy link to this part"
      aria-label="Copy link to this part"
      className={`inline-flex items-center text-muted-foreground hover:text-primary transition-colors ${className}`}
    >
      {done ? <Check className="h-4 w-4 text-emerald-500" /> : <Link2 className="h-4 w-4" />}
    </button>
  );
}

export function Block({ b, sectionId = '' }: { b: GuideBlock; sectionId?: string }) {
  switch (b.type) {
    case 'p':
      if (b.text.startsWith('-# '))
        return <p className="text-xs text-muted-foreground"><Inline text={b.text.slice(3)} /></p>;
      return <p className="text-muted-foreground leading-relaxed"><Inline text={b.text} /></p>;
    case 'sub': {
      const id = subAnchor(sectionId, b);
      return (
        <h3 id={id} className="group font-semibold text-foreground pt-2 scroll-mt-20 flex items-center gap-2">
          {b.text}
          <CopyLink id={id} className="opacity-0 group-hover:opacity-100 focus:opacity-100" />
        </h3>
      );
    }
    case 'list': {
      const Tag = b.ordered ? 'ol' : 'ul';
      return (
        <Tag className={`space-y-1.5 pl-5 text-muted-foreground ${b.ordered ? 'list-decimal' : 'list-disc'} marker:text-primary/70`}>
          {b.items.map((it, i) => (
            <li key={i} className="leading-relaxed pl-1"><Inline text={it} /></li>
          ))}
        </Tag>
      );
    }
    case 'callout': {
      const s = CALLOUT_STYLE[b.tone];
      const Icon = s.icon;
      return (
        <div className={`flex gap-3 rounded-lg border p-3 ${s.cls}`}>
          <Icon className={`h-5 w-5 shrink-0 mt-0.5 ${s.iconCls}`} />
          <div className="space-y-0.5">
            {b.title && <div className="font-semibold text-foreground">{b.title}</div>}
            <div className="text-muted-foreground leading-relaxed"><Inline text={b.text} /></div>
          </div>
        </div>
      );
    }
    case 'table':
      return (
        <div className="rounded-lg border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {b.head.map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={`px-3 py-1.5 ${j === 0 ? 'font-medium' : 'text-muted-foreground tabular-nums'}`}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'fold':
      return (
        <details className="group rounded-lg border">
          <summary className="flex cursor-pointer select-none items-center gap-2 px-3 py-2 font-medium text-foreground hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
            <span className="text-muted-foreground transition-transform group-open:rotate-90">▸</span>
            {b.title}
          </summary>
          <div className="grid gap-3 border-t p-3 md:grid-cols-2">
            {b.blocks.map((x, i) => <Block key={i} b={x} sectionId={sectionId} />)}
          </div>
        </details>
      );
    case 'links':
      return (
        <ul className="space-y-1.5">
          {b.links.map((l) => (
            <li key={l.url} className="flex flex-wrap items-baseline gap-x-2">
              <GuideLink label={l.label} url={l.url} />
              {l.note && <span className="text-xs text-muted-foreground">— {l.note}</span>}
            </li>
          ))}
        </ul>
      );
  }
}

export function CopyDiscord({ section }: { section: GuideSection }) {
  const [copied, setCopied] = useState<number | null>(null);
  const messages = sectionToDiscord(section, GUIDE_SITE_URL);
  const copy = async (i: number) => {
    await navigator.clipboard.writeText(messages[i]);
    setCopied(i);
    setTimeout(() => setCopied(null), 1500);
  };
  return (
    <div className="flex gap-1 shrink-0">
      {messages.map((_, i) => (
        <Button key={i} variant="outline" size="sm" onClick={() => copy(i)} title="Copy as Discord message">
          {copied === i ? <Check className="h-4 w-4 mr-1 text-emerald-500" /> : <Copy className="h-4 w-4 mr-1" />}
          {messages.length > 1 ? `Discord ${i + 1}/${messages.length}` : 'Discord'}
        </Button>
      ))}
    </div>
  );
}

/** One guide section as a card: title, blurb, Discord copy, blocks, optional extra content (tools). `lead` renders above the blocks. */
export function GuideSectionCard({ section, children, lead }: { section: GuideSection; children?: ReactNode; lead?: ReactNode }) {
  return (
    <Card id={section.id} className="scroll-mt-20">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <CardTitle className="text-xl flex items-center gap-2">
              <span>{section.emoji}</span>
              {section.title}
              <CopyLink id={section.id} />
            </CardTitle>
            <CardDescription>{section.blurb}</CardDescription>
          </div>
          <CopyDiscord section={section} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {lead}
        {section.blocks.map((b, i) => (
          <Fragment key={i}><Block b={b} sectionId={section.id} /></Fragment>
        ))}
        {children}
      </CardContent>
    </Card>
  );
}
