import { redirect } from 'next/navigation';

/** Assault rankings moved to a tab on the main leaderboard; keep old links working. */
export default function AssaultLeaderboardRedirect() {
  redirect('/leaderboard?board=assault');
}
