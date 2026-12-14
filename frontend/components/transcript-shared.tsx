'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Loader2, Pencil } from 'lucide-react'
import { cn } from '@/lib/utils'
import { copyText } from '@/lib/clipboard'
import type { SpeakerSummary } from '@/lib/api/view-models'

export const STAGE_LABELS: Record<string, string> = {
  normalizing: 'normalizando',
  transcribing: 'transcribiendo',
  diarizing: 'identificando hablantes',
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('es', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function transcriptHref(id: string): string {
  return `/t/${id}`
}

// One colour per speaker, in order of first appearance.
const SPEAKER_COLORS = [
  { text: 'text-sky-700 dark:text-sky-300', dot: 'bg-sky-500', border: 'border-sky-500/50' },
  { text: 'text-amber-700 dark:text-amber-300', dot: 'bg-amber-500', border: 'border-amber-500/50' },
  { text: 'text-violet-700 dark:text-violet-300', dot: 'bg-violet-500', border: 'border-violet-500/50' },
  { text: 'text-rose-700 dark:text-rose-300', dot: 'bg-rose-500', border: 'border-rose-500/50' },
  { text: 'text-emerald-700 dark:text-emerald-300', dot: 'bg-emerald-500', border: 'border-emerald-500/50' },
  { text: 'text-orange-700 dark:text-orange-300', dot: 'bg-orange-500', border: 'border-orange-500/50' },
]
export const speakerColor = (i: number) => SPEAKER_COLORS[i % SPEAKER_COLORS.length]

export type CopyState = 'idle' | 'copying' | 'copied' | 'error'

export function useCopyFeedback() {
  const [state, setState] = useState<CopyState>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])
  const run = (source: Parameters<typeof copyText>[0]) => {
    setState('copying')
    copyText(source)
      .then(() => setState('copied'))
      .catch(() => setState('error'))
      .finally(() => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setState('idle'), 2000)
      })
  }
  return [state, run] as const
}

export const pillButton =
  'inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-60'

export function CopyButton({
  state,
  onClick,
  label,
  className,
  compact = false,
}: {
  state: CopyState
  onClick: () => void
  label: string
  className?: string
  /** Icon-only below the sm breakpoint, so a row's actions fit one line. */
  compact?: boolean
}) {
  const Icon = state === 'copied' ? Check : state === 'copying' ? Loader2 : Copy
  return (
    <button
      onClick={onClick}
      disabled={state === 'copying'}
      aria-live="polite"
      className={cn(
        pillButton,
        state === 'copied' && 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400',
        state === 'error' && 'border-destructive/40 text-destructive',
        className,
      )}
    >
      <Icon className={cn('size-3.5', state === 'copying' && 'animate-spin')} />
      <span className={cn(compact && state !== 'error' && 'sr-only sm:not-sr-only')}>
        {state === 'copied' ? 'Copiado' : state === 'error' ? 'No se pudo copiar' : label}
      </span>
    </button>
  )
}

export function SpeakerChip({
  speaker,
  onRename,
}: {
  speaker: SpeakerSummary
  onRename: (oldName: string, newName: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(speaker.name)
  const [saving, setSaving] = useState(false)
  const color = speakerColor(speaker.color)

  const save = () => {
    const next = name.trim()
    if (!next || next === speaker.name) {
      setEditing(false)
      setName(speaker.name)
      return
    }
    setSaving(true)
    onRename(speaker.name, next)
      .then(() => setEditing(false))
      .catch(() => setName(speaker.name))
      .finally(() => setSaving(false))
  }

  return (
    <li className="inline-flex items-center gap-2 rounded-full border border-border bg-card py-1 pl-2.5 pr-1.5 text-sm">
      <span className={cn('size-2.5 shrink-0 rounded-full', color.dot)} />
      {editing ? (
        <input
          autoFocus
          value={name}
          disabled={saving}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') {
              setName(speaker.name)
              setEditing(false)
            }
          }}
          className="w-32 bg-transparent font-medium outline-none"
          aria-label={`Nuevo nombre para ${speaker.name}`}
        />
      ) : (
        <span className={cn('font-medium', color.text)}>{speaker.name}</span>
      )}
      <span className="font-mono text-[11px] text-muted-foreground">
        {Math.round(speaker.share * 100)}%
      </span>
      <button
        onClick={() => (editing ? save() : setEditing(true))}
        title={editing ? 'Guardar' : 'Ponerle nombre'}
        aria-label={editing ? 'Guardar nombre' : `Renombrar ${speaker.name}`}
        className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        {saving ? (
          <Loader2 className="size-3 animate-spin" />
        ) : editing ? (
          <Check className="size-3" />
        ) : (
          <Pencil className="size-3" />
        )}
      </button>
    </li>
  )
}
