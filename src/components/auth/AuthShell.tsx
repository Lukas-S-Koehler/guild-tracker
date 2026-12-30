import { DreamMark } from '@/components/brand/DreamMark';

/**
 * Frame for /login and /signup. Sits inside the root layout's <main> (nav + footer already there),
 * so it only centers the card in the space left, no full-screen box of its own.
 */
export default function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[calc(100dvh-14rem)] items-center justify-center py-4 sm:py-8">
      <div className="relative w-full max-w-sm">
        <div aria-hidden className="pointer-events-none absolute -inset-x-10 -top-10 h-48 rounded-full bg-crystal/10 blur-3xl" />
        <div className="relative rounded-xl border border-crystal/20 bg-card/80 p-6 shadow-xl shadow-black/20 backdrop-blur sm:p-7">
          <div className="mb-6 flex flex-col items-center gap-2 text-center">
            <DreamMark className="h-9 w-9" />
            <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
            <p className="text-sm text-muted-foreground">{subtitle}</p>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

/** "or with email" divider between the Discord button and the email form. */
export function AuthDivider() {
  return (
    <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
      <div className="h-px flex-1 bg-border" />
      or with email
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}
