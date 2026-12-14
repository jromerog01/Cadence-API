'use client'

import { useEffect, useState } from 'react'
import { AppShell, viewHref } from '@/components/app-shell'
import { UploadSection } from '@/components/upload-section'
import { LibrarySection } from '@/components/library-section'
import type { View } from '@/components/top-nav'

const viewFromUrl = (): View =>
  new URLSearchParams(window.location.search).get('vista') === 'transcripciones'
    ? 'library'
    : 'upload'

export default function Page() {
  const [view, setView] = useState<View>('upload')

  // The view lives in the URL (?vista=transcripciones) so that "back" from a
  // transcript page, a reload or a bookmark lands on the right tab.
  useEffect(() => {
    setView(viewFromUrl())
    const onPop = () => setView(viewFromUrl())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const changeView = (v: View) => {
    setView(v)
    window.history.pushState(null, '', viewHref(v))
  }

  return (
    <AppShell view={view} onViewChange={changeView}>
      {(user) =>
        view === 'upload' ? (
          <UploadSection onViewLibrary={() => changeView('library')} />
        ) : (
          <LibrarySection user={user} />
        )
      }
    </AppShell>
  )
}
