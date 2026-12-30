'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { Loader2 } from 'lucide-react';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredRole?: 'MEMBER' | 'OFFICER' | 'DEPUTY' | 'LEADER';
  requiredGuildLeader?: string;
}

export default function ProtectedRoute({ children, requiredRole, requiredGuildLeader }: ProtectedRouteProps) {
  const { user, loading, currentGuild, guilds, hasRole, isLeaderOf, isSuperAdmin, signOut, isAwaitingAssignment } = useAuth();
  const router = useRouter();
  const [isRedirecting, setIsRedirecting] = useState(false);

  useEffect(() => {
    if (loading) return;

    // Guest mode — only MEMBER routes allowed, and only if a guild is loaded
    if (!user) {
      const isGuestAllowed = requiredRole === 'MEMBER' && !requiredGuildLeader && currentGuild;
      if (!isGuestAllowed) {
        setIsRedirecting(true);
        router.push('/login');
      }
      return;
    }

    // Super admin bypasses all role/guild checks
    if (isSuperAdmin) return;

    // Signed in but not assigned yet — same access as a guest
    if (isAwaitingAssignment) {
      if (requiredRole !== 'MEMBER' || requiredGuildLeader) {
        setIsRedirecting(true);
        router.push('/settings');
      }
      return;
    }

    // User has no guilds at all - show a message instead of redirecting
    if (guilds.length === 0) {
      return; // Will show "no guilds" message below
    }

    // No guild selected but has guilds - redirect to guild selection
    if (!currentGuild) {
      setIsRedirecting(true);
      router.push('/guilds');
      return;
    }

    // Check role requirement
    if (requiredRole && !hasRole(requiredRole)) {
      setIsRedirecting(true);
      router.push('/');
      return;
    }

    // Check specific guild leader requirement
    if (requiredGuildLeader && !isLeaderOf(requiredGuildLeader)) {
      setIsRedirecting(true);
      router.push('/');
    }
  }, [user, loading, currentGuild, guilds, requiredRole, requiredGuildLeader, hasRole, isLeaderOf, isSuperAdmin, isAwaitingAssignment, router]);

  // Show loading state
  if (loading || isRedirecting) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Guest mode (or awaiting assignment) — allow MEMBER routes
  if ((!user || isAwaitingAssignment) && requiredRole === 'MEMBER' && !requiredGuildLeader && currentGuild) {
    return <>{children}</>;
  }

  // Not authenticated
  if (!user) {
    return null; // Will redirect
  }

  // Super admin bypasses all checks
  if (isSuperAdmin) {
    return <>{children}</>;
  }

  // User has no guilds - show helpful message
  if (guilds.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-bold">Not assigned yet</h1>
          <p className="text-muted-foreground">
            Claim your IdleMMO character and a guild admin will approve it. Your guild access follows your characters automatically.
          </p>
          <a href="/settings" className="text-primary hover:underline block">Claim your character →</a>
          <button
            onClick={async () => {
              await signOut();
              router.push('/login');
            }}
            className="text-primary hover:underline"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // No guild selected but has guilds
  if (!currentGuild) {
    return null; // Will redirect to guild selection
  }

  // Super admin bypasses all checks
  if (!isSuperAdmin) {
    if (requiredRole && !hasRole(requiredRole)) {
      return (
        <div className="min-h-screen flex items-center justify-center">
          <div className="text-center space-y-4">
            <h1 className="text-2xl font-bold">Access Denied</h1>
            <p className="text-muted-foreground">
              You need {requiredRole} permissions to access this page.
            </p>
          </div>
        </div>
      );
    }

    if (requiredGuildLeader && !isLeaderOf(requiredGuildLeader)) {
      return (
        <div className="min-h-screen flex items-center justify-center">
          <div className="text-center space-y-4">
            <h1 className="text-2xl font-bold">Access Denied</h1>
            <p className="text-muted-foreground">
              Only the {requiredGuildLeader} leader can access this page.
            </p>
          </div>
        </div>
      );
    }
  }

  return <>{children}</>;
}
