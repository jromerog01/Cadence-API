'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { TopNav, type View } from '@/components/top-nav'
import { LoginScreen } from '@/components/login-screen'
import { api, type AuthUser } from '@/lib/api/client'

export const viewHref = (v: View) => (v === 'library' ? '/?vista=transcripciones' : '/')

/** Session check, login screen and top navigation shared by every page. */
export function AppShell({
  view,
  onViewChange,
  children,
}: {
  view: View | null
  /** In-page view switch (home); other pages navigate to the home URL. */
  onViewChange?: (v: View) => void
  children: (user: AuthUser) => ReactNode
}) {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined)

  useEffect(() => {
    api.me().then(setUser).catch(() => setUser(null))
  }, [])

  if (user === undefined) {
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </main>
    )
  }

  if (user === null) {
    return <LoginScreen onLogin={setUser} />
  }

  return (
    <main className="min-h-dvh">
      <TopNav
        view={view}
        onViewChange={onViewChange ?? ((v) => window.location.assign(viewHref(v)))}
        user={user}
        onLogout={() => api.logout().then(() => setUser(null))}
      />
      {children(user)}
    </main>
  )
}
