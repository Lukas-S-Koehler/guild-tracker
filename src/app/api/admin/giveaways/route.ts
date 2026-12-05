import { NextRequest, NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/auth-helpers';
import { createAdminClient } from '@/lib/supabase-server';
import { siteList } from '@/lib/giveaway-site';
import { DEFAULT_RULES, getChannelPot, getRules, parsePot, setChannelPot, setRules } from '@/lib/giveaways';

export const dynamic = 'force-dynamic';

const GIVEAWAY_CHANNEL = '1444813206592950477'; // #giveaway

/** Admin → Discord → Giveaways: overview, rules text, rolled-over pots. Officers see, deputies+ edit. */
export async function GET(req: NextRequest) {
  const auth = await verifyAuth(req, 'OFFICER');
  if (auth instanceof NextResponse) return auth;
  const supabase = createAdminClient();
  const list = await siteList(supabase);
  const channels = Array.from(new Set([GIVEAWAY_CHANNEL, ...list.live.map((g) => g.channel_id), ...list.ended.map((g) => g.channel_id)]));
  const pots = await Promise.all(channels.map(async (c) => ({ channel_id: c, pot: ((await getChannelPot(supabase, c)) ?? []).map((p) => p.label).join('\n') })));
  return NextResponse.json({ ...list, rules: await getRules(supabase), default_rules: DEFAULT_RULES, pots });
}

/** Body: { action: 'rules', text } | { action: 'pot', channel_id, text } */
export async function POST(req: NextRequest) {
  const auth = await verifyAuth(req, 'DEPUTY');
  if (auth instanceof NextResponse) return auth;
  const body = (await req.json().catch(() => ({}))) as { action?: string; text?: string; channel_id?: string };
  const supabase = createAdminClient();
  if (body.action === 'rules') {
    await setRules(supabase, body.text ?? null);
    return NextResponse.json({ ok: true });
  }
  if (body.action === 'pot' && body.channel_id && /^\d{17,20}$/.test(body.channel_id)) {
    const old = (await getChannelPot(supabase, body.channel_id)) ?? [];
    const pot = parsePot(body.text ?? '')?.map((p) => old.find((o) => o.label === p.label) ?? p) ?? null;
    await setChannelPot(supabase, body.channel_id, pot);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
