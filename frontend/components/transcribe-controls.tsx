'use client'

import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Sparkles, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { api, type WhisperModel } from '@/lib/api/client'

const SETTINGS_STORAGE_KEY = 'cadence:transcribe-settings'
const LEGACY_MODEL_KEY = 'cadence:preferred-model'
const LEGACY_LANGUAGE_KEY = 'cadence:preferred-language'

// Measured on the ProDesk (sherpa-onnx, 4 threads): ~0.2x audio duration.
export const DIARIZATION_SPEED_FACTOR = 0.2

export const LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Detectar idioma' },
  { value: 'es', label: 'Español' },
  { value: 'en', label: 'Inglés' },
  { value: 'pt', label: 'Portugués' },
  { value: 'fr', label: 'Francés' },
  { value: 'de', label: 'Alemán' },
  { value: 'it', label: 'Italiano' },
]

export const SPEAKER_COUNT_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: 'Detectar cuántas' },
  ...[2, 3, 4, 5, 6].map((n) => ({ value: n, label: `${n} personas` })),
]

export type TranscribeSettings = {
  model: string
  language: string
  diarize: boolean
  numSpeakers: number | null
}

export function formatEstimate(seconds: number): string {
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))} s`
  if (seconds < 3600) return `~${Math.round(seconds / 60)} min`
  const h = Math.floor(seconds / 3600)
  const m = Math.round((seconds % 3600) / 60)
  return `~${h} h${m ? ` ${m} min` : ''}`
}

export function estimateSeconds(
  settings: Pick<TranscribeSettings, 'diarize'>,
  model: WhisperModel | undefined,
  durationSeconds: number | null | undefined,
): number | null {
  if (!durationSeconds || !model) return null
  return durationSeconds * (model.speed_factor + (settings.diarize ? DIARIZATION_SPEED_FACTOR : 0))
}

export function useModels() {
  return useQuery({ queryKey: ['models'], queryFn: api.listModels, staleTime: Infinity })
}

/** Last settings the user transcribed with (localStorage), falling back to
 * the server's default model. */
export function usePreferredSettings(models: WhisperModel[]) {
  const [prefs, setPrefs] = useState<TranscribeSettings | null>(null)
  useEffect(() => {
    if (models.length === 0) return
    let stored: Partial<TranscribeSettings> = {}
    try {
      stored = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')
    } catch {
      stored = {}
    }
    const wantedModel = stored.model ?? window.localStorage.getItem(LEGACY_MODEL_KEY)
    const model =
      models.find((m) => m.name === wantedModel)?.name ??
      models.find((m) => m.default)?.name ??
      models[0].name
    setPrefs({
      model,
      language: stored.language ?? window.localStorage.getItem(LEGACY_LANGUAGE_KEY) ?? '',
      diarize: stored.diarize ?? false,
      numSpeakers: stored.numSpeakers ?? null,
    })
  }, [models])
  return prefs
}

export function rememberSettings(settings: TranscribeSettings) {
  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings))
}

const pill =
  'flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm'

export function SpeakerCountSelect({
  value,
  onChange,
  disabled,
}: {
  value: number | null
  onChange: (value: number | null) => void
  disabled?: boolean
}) {
  return (
    <label className={pill}>
      <span className="sr-only">Número de personas</span>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
        disabled={disabled}
        className="cursor-pointer bg-transparent font-medium outline-none"
      >
        {SPEAKER_COUNT_OPTIONS.map((o) => (
          <option key={o.label} value={o.value ?? ''}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function TranscribeControls({
  models,
  value,
  onChange,
  durationSeconds,
  onSubmit,
  submitting = false,
  submitLabel = 'Transcribir',
  className,
}: {
  models: WhisperModel[]
  value: TranscribeSettings
  onChange: (value: TranscribeSettings) => void
  durationSeconds?: number | null
  onSubmit: () => void
  submitting?: boolean
  submitLabel?: string
  className?: string
}) {
  const selected = models.find((m) => m.name === value.model)
  const total = estimateSeconds(value, selected, durationSeconds)
  const set = (patch: Partial<TranscribeSettings>) => onChange({ ...value, ...patch })

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <label className={cn(pill, 'min-w-0 max-w-full')}>
          <span className="shrink-0 text-muted-foreground">Modelo</span>
          <select
            value={value.model}
            onChange={(e) => set({ model: e.target.value })}
            disabled={submitting}
            className="min-w-0 cursor-pointer truncate bg-transparent font-medium outline-none"
          >
            {models.map((m) => {
              const est = estimateSeconds(value, m, durationSeconds)
              return (
                <option key={m.name} value={m.name}>
                  {m.name} — {m.role}
                  {est != null ? ` · ${formatEstimate(est)}` : ''}
                </option>
              )
            })}
          </select>
        </label>

        <label className={pill}>
          <span className="sr-only">Idioma</span>
          <select
            value={value.language}
            onChange={(e) => set({ language: e.target.value })}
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

        <label
          className={cn(
            pill,
            'cursor-pointer select-none transition-colors',
            value.diarize && 'border-accent-foreground/30 bg-accent text-accent-foreground',
          )}
          title="Distingue a las distintas personas que hablan (Hablante 1, Hablante 2…)"
        >
          <input
            type="checkbox"
            checked={value.diarize}
            onChange={(e) => set({ diarize: e.target.checked })}
            disabled={submitting}
            className="size-3.5 accent-current"
          />
          <Users className="size-3.5" />
          <span className="font-medium">Identificar hablantes</span>
        </label>

        {value.diarize && (
          <SpeakerCountSelect
            value={value.numSpeakers}
            onChange={(numSpeakers) => set({ numSpeakers })}
            disabled={submitting}
          />
        )}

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
          {value.diarize && ' · + hablantes'}
          {total != null ? ` · tardará ${formatEstimate(total)} aprox.` : ''}
          {value.diarize && !value.numSpeakers && ' · si sabes cuántas personas son, indícalo: acierta más'}
        </p>
      )}
    </div>
  )
}
