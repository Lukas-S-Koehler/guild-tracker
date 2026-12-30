import { EXTRA_DEEP_DIVES, GUIDE_PAGES, pageHref } from '@/lib/game-guide';

/**
 * Guide access: the overview, the New Player Guide, Market & Trading and Tools & Links are public (signed out too).
 * In-depth guides need an account: signed-out visitors get a sign-in prompt instead.
 */
export const PUBLIC_GUIDE_PATHS = ['/guide', '/guide/new-player', '/guide/market', '/guide/tools'];
export const isPublicGuide = (href: string) => PUBLIC_GUIDE_PATHS.includes(href.split('#')[0]);
export const loginHref = (next: string) => `/login?next=${encodeURIComponent(next)}`;
export const signupHref = (next: string) => `/signup?next=${encodeURIComponent(next)}`;

/** Every in-depth guide (own route or /guide/<slug>), for prompts and the overview. */
export const DEEP_DIVES = [
  ...GUIDE_PAGES.filter((p) => p.kind === 'deep-dive').map((p) => ({ href: pageHref(p), emoji: p.emoji, image: p.image, title: p.title, blurb: p.blurb })),
  ...EXTRA_DEEP_DIVES.map(({ href, emoji, image, title, blurb }) => ({ href, emoji, image, title, blurb })),
];
