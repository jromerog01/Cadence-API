'use client'

import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { api, type WhisperModel } from '@/lib/api/client'

const MODEL_STORAGE_KEY = 'cadence:preferred-model'
const LANGUAGE_STORAGE_KEY = 'cadence:preferred-language'

export const LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Detectar idioma' },
  { value: 'es', label: 'Español' },
  { value: 'en', label: 'Inglés' },
  { value: 'pt', label: 'Portugués' },
  { value: 'fr', label: 'Francés' },
  { value: 'de', label: 'Alemán' },
  { value: 'it', label: 'Italiano' },
]

export function formatEstimate(seconds: number): string {
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))} s`
  if (seconds < 3600) return `~${Math.round(seconds / 60)} min`
  const h = Math.floor(seconds / 3600)
  const m = Math.round((seconds % 3600) / 60)
  return `~${h} h${m ? ` ${m} min` : ''}`
}

export function useModels() {
  return useQuery({ queryKey: ['models'], queryFn: api.listModels, staleTime: Infinity })
}

/** Last model/language the user transcribed with (localStorage), falling
 * back to the server's default model. */
export function usePreferredSettings(models: WhisperModel[]) {
  const [prefs, setPrefs] = useState<{ model: string; language: string } | null>(null)
  useEffect(() => {
    if (models.length === 0) return
    const stored = window.localStorage.getItem(MODEL_STORAGE_KEY)
    const model =
      models.find((m) => m.name === stored)?.name ??
      models.find((m) => m.default)?.name ??
      models[0].name
    setPrefs({ model, language: window.localStorage.getItem(LANGUAGE_STORAGE_KEY) ?? '' })
  }, [models])
  return prefs
}

export function rememberSettings(model: string, language: string) {
  window.localStorage.setItem(MODEL_STORAGE_KEY, model)
  window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
}

export function TranscribeControls({
  models,
  model,
  language,
  durationSeconds,
  onModelChange,
  onLanguageChange,
  onSubmit,
  submitting = false,
  submitLabel = 'Transcribir',
  className,
}: {
  models: WhisperModel[]
  model: string
  language: string
  durationSeconds?: number | null
  onModelChange: (model: string) => void
  onLanguageChange: (language: string) => void
  onSubmit: () => void
  submitting?: boolean
  submitLabel?: string
  className?: string
}) {
  const selected = models.find((m) => m.name === model)
  const estimate = (m: WhisperModel) =>
    durationSeconds ? ` · ${formatEstimate(durationSeconds * m.speed_factor)}` : ''

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 max-w-full items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm">
          <span className="shrink-0 text-muted-foreground">Modelo</span>
          <select
            value={model}
            onChange={(e) => onModelChange(e.target.value)}
            disabled={submitting}
            className="min-w-0 cursor-pointer truncate bg-transparent font-medium outline-none"
          >
            {models.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name} — {m.role}
                {estimate(m)}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm">
          <span className="sr-only">Idioma</span>
          <select
            value={language}
            onChange={(e) => onLanguageChange(e.target.value)}
            disabled={submitting}
            className="cursor-pointer bg-transparent font-medium outline-none"
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <button
          onClick={onSubmit}
          disabled={submitting || !selected}
          className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {submitting ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          {submitLabel}
        </button>
      </div>
      {selected && (
        <p className="font-mono text-[11px] text-muted-foreground">
          {selected.name}: {selected.role} · ~{selected.ram_gb} GB RAM
          {durationSeconds
            ? ` · tardará ${formatEstimate(durationSeconds * selected.speed_factor)} aprox.`
            : ''}
        </p>
      )}
    </div>
  )
}
