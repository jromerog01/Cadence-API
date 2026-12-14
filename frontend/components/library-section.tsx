'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, AlertTriangle, Check, ChevronDown, Clock, Copy, Cpu, FileAudio, Loader2, Pencil, Play, RefreshCw, Search, Trash2, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ExportMenu } from '@/components/export-menu'
import {
  DIARIZATION_SPEED_FACTOR,
  SpeakerCountSelect,
  TranscribeControls,
  formatEstimate,
  rememberSettings,
  useModels,
  usePreferredSettings,
  type TranscribeSettings,
} from '@/components/transcribe-controls'
import { api, type AuthUser } from '@/lib/api/client'
import { copyText } from '@/lib/clipboard'
import {
  speakerSummary,
  toViewModel,
  transcriptText,
  type SpeakerSummary,
  type Transcription,
} from '@/lib/api/view-models'

const STAGE_LABELS: Record<string, string> = {
  normalizing: 'normalizando',
  transcribing: 'transcribiendo',
  diarizing: 'identificando hablantes',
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
const speakerColor = (i: number) => SPEAKER_COLORS[i % SPEAKER_COLORS.length]

function SpeakerChip({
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
        {saving ? <Loader2 className="size-3 animate-spin" /> : editing ? <Check className="size-3" /> : <Pencil className="size-3" />}
      </button>
    </li>
  )
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('es', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

type CopyState = 'idle' | 'copying' | 'copied' | 'error'

function useCopyFeedback() {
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

function CopyButton({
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
  /** Icon-only below the sm breakpoint, so the row's actions fit one line. */
  compact?: boolean
}) {
  const Icon = state === 'copied' ? Check : state === 'copying' ? Loader2 : Copy
  return (
    <button
      onClick={onClick}
      disabled={state === 'copying'}
      aria-live="polite"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-60',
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

function TranscriptionRow({ t, onDelete }: { t: Transcription; onDelete: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement>(null)
  const activeRef = useRef<HTMLLIElement>(null)
  const queryClient = useQueryClient()
  const [copyState, copy] = useCopyFeedback()
  const [copyTsState, copyTs] = useCopyFeedback()
  const pending = t.status === 'pendiente'
  const processing = t.status === 'procesando'
  const errored = t.status === 'error'
  const ready = t.status === 'listo'
  const expandable = ready || processing

  // Model picker: always shown for pending/failed jobs, on demand
  // ("Otro modelo") for finished ones.
  const { data: models = [] } = useModels()
  const prefs = usePreferredSettings(models)
  const [showRetranscribe, setShowRetranscribe] = useState(false)
  const [choice, setChoice] = useState<TranscribeSettings | null>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  useEffect(() => {
    if (choice || !prefs) return
    // Defaults to the last model the user picked, and the job's language.
    setChoice({ ...prefs, language: t.languageCode ?? prefs.language })
  }, [prefs, choice, t.languageCode])

  const startTranscription = () => {
    if (!choice) return
    setStarting(true)
    setStartError(null)
    rememberSettings(choice)
    api
      .transcribe(t.id, {
        model: choice.model,
        language: choice.language || null,
        diarize: choice.diarize,
        num_speakers: choice.diarize ? choice.numSpeakers : null,
      })
      .then(() => {
        setShowRetranscribe(false)
        setOpen(false)
        queryClient.removeQueries({ queryKey: ['job', t.id] })
        return queryClient.invalidateQueries({ queryKey: ['jobs'] })
      })
      .catch((err: Error) => setStartError(err.message))
      .finally(() => setStarting(false))
  }
  const showPicker = (pending || errored || (ready && showRetranscribe)) && t.hasAudio && choice

  // "Identificar hablantes" on an existing transcript: no re-transcription.
  const [showDiarize, setShowDiarize] = useState(false)
  const [diarizeCount, setDiarizeCount] = useState<number | null>(null)
  const startDiarization = () => {
    setStarting(true)
    setStartError(null)
    api
      .diarize(t.id, diarizeCount)
      .then(() => {
        setShowDiarize(false)
        queryClient.removeQueries({ queryKey: ['job', t.id] })
        return queryClient.invalidateQueries({ queryKey: ['jobs'] })
      })
      .catch((err: Error) => setStartError(err.message))
      .finally(() => setStarting(false))
  }
  const renameSpeaker = (oldName: string, newName: string) =>
    api.renameSpeaker(t.id, oldName, newName).then((job) => {
      queryClient.setQueryData(['job', t.id], toViewModel(job))
    })

  // The jobs list endpoint never includes segment text (too expensive to
  // load for every row), so viewing a transcript requires fetching the
  // full job detail — polled while processing to show text as it's
  // transcribed, fetched once for finished jobs.
  const { data: detail } = useQuery({
    queryKey: ['job', t.id],
    queryFn: () => api.getJob(t.id).then(toViewModel),
    enabled: open && expandable,
    refetchInterval: open && processing ? 2000 : false,
  })
  const segments = detail?.segments ?? []
  const speakers = useMemo(() => (detail ? speakerSummary(detail) : []), [detail])
  const speakerIndex = useMemo(
    () => new Map(speakers.map((sp) => [sp.name, sp.color])),
    [speakers],
  )

  // Copying works without expanding the row: reuse the cached detail if
  // it's there, otherwise fetch it (and leave it cached for "Ver").
  const loadDetail = () =>
    queryClient.fetchQuery({
      queryKey: ['job', t.id],
      queryFn: () => api.getJob(t.id).then(toViewModel),
      staleTime: ready ? Infinity : 0,
    })
  const textSource = (withTimestamps: boolean) =>
    detail && ready
      ? transcriptText(detail, withTimestamps)
      : () => loadDetail().then((d) => transcriptText(d, withTimestamps))

  // Two-step delete: first click arms it, a second within 3s confirms.
  useEffect(() => {
    if (!confirmDelete) return
    const id = setTimeout(() => setConfirmDelete(false), 3000)
    return () => clearTimeout(id)
  }, [confirmDelete])

  const activeIndex = playing || currentTime > 0
    ? segments.findIndex((s) => currentTime >= s.startSeconds && currentTime < s.endSeconds)
    : -1

  useEffect(() => {
    if (playing && activeRef.current) {
      activeRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [activeIndex, playing])

  const seek = (seconds: number) => {
    const audio = audioRef.current
    if (!audio) return
    audio.currentTime = seconds
    void audio.play().catch(() => {})
  }

  const showPlayer = ready && t.hasAudio

  return (
    // No overflow-hidden here: it would clip the export dropdown/error
    // tooltip, which are absolutely positioned and can extend past this
    // card's own box (that's what was cutting them off on narrow screens).
    <article
      className={cn(
        'rounded-xl border border-border bg-card transition-shadow',
        open && 'shadow-sm ring-1 ring-ring/10',
      )}
    >
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-4 sm:items-center">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <FileAudio className="size-5" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 text-pretty break-words text-base font-semibold tracking-tight">
              {expandable ? (
                <button
                  onClick={() => setOpen((v) => !v)}
                  className="text-left hover:underline hover:underline-offset-4"
                >
                  {t.title}
                </button>
              ) : (
                t.title
              )}
            </h3>
            {processing && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                <Loader2 className="size-3 animate-spin" />
                {t.stage && STAGE_LABELS[t.stage] ? STAGE_LABELS[t.stage] : 'en cola'}
                {' · '}
                {Math.round(t.progress * 100)}%
              </span>
            )}
            {pending && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 font-mono text-[11px] text-accent-foreground">
                sin transcribir
              </span>
            )}
            {errored && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 font-mono text-[11px] text-destructive"
                title={t.errorMessage ?? undefined}
              >
                <AlertCircle className="size-3" />
                error
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3" />
              {t.duration}
            </span>
            {!pending && <span>{t.words.toLocaleString('es')} palabras</span>}
            {!pending && (
              <span className="inline-flex items-center gap-1" title="Modelo usado">
                <Cpu className="size-3" />
                {t.model}
              </span>
            )}
            <span>{formatDate(t.createdAt)}</span>
            {ready && !t.hasAudio && <span title="El audio original ya no está guardado">sin audio</span>}
          </div>
          {ready && t.errorMessage && (
            <p className="mt-1.5 inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300">
              <AlertTriangle className="size-3" />
              {t.errorMessage}
            </p>
          )}
          {errored && t.errorMessage && (
            <p className="mt-1.5 text-xs text-destructive">{t.errorMessage}</p>
          )}
          {processing && (
            <div className="mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-foreground transition-all"
                style={{ width: `${Math.round(t.progress * 100)}%` }}
              />
            </div>
          )}
        </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {ready && (
            <CopyButton
              state={copyState}
              onClick={() => copy(textSource(false))}
              label="Copiar"
              compact
              className="max-sm:px-2.5"
            />
          )}
          {ready && <ExportMenu transcription={t} />}
          <button
            onClick={() => setOpen((v) => !v)}
            disabled={!expandable}
            aria-expanded={open}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            {open ? 'Ocultar' : 'Ver'}
            <ChevronDown
              className={cn('size-3.5 transition-transform', open && 'rotate-180')}
            />
          </button>
          {confirmDelete ? (
            <button
              onClick={() => onDelete(t.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-destructive px-3 text-sm font-medium text-white transition-colors hover:bg-destructive/90"
            >
              <Trash2 className="size-3.5" />
              {processing ? '¿Cancelar?' : '¿Eliminar?'}
            </button>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              aria-label={`Eliminar ${t.title}`}
              title={processing ? 'Cancelar' : 'Eliminar'}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      </div>

      {(showPicker || startError) && (
        <div className="border-t border-border px-5 py-4">
          {ready && (
            <p className="mb-2 text-xs text-muted-foreground">
              Se volverá a transcribir con el modelo que elijas y{' '}
              <span className="font-medium text-foreground">se reemplazará la transcripción actual</span>.
            </p>
          )}
          {showPicker && (
            <TranscribeControls
              models={models}
              value={choice}
              onChange={setChoice}
              durationSeconds={t.durationSeconds}
              onSubmit={startTranscription}
              submitting={starting}
              submitLabel={pending ? 'Transcribir' : errored ? 'Reintentar' : 'Re-transcribir'}
            />
          )}
          {startError && <p className="mt-2 text-xs text-destructive">{startError}</p>}
        </div>
      )}

      {open && expandable && (
        <div className="rounded-b-xl border-t border-border bg-secondary/40">
          {ready && (
            <div className="flex flex-col gap-3 border-b border-border bg-card px-5 py-3 sm:flex-row sm:items-center">
              {showPlayer ? (
                <audio
                  ref={audioRef}
                  controls
                  preload="metadata"
                  src={`/api/jobs/${t.id}/audio`}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  className="h-10 w-full min-w-0 flex-1"
                />
              ) : (
                <p className="flex-1 text-xs text-muted-foreground">
                  El audio original no está disponible para esta transcripción.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <CopyButton
                  state={copyTsState}
                  onClick={() => copyTs(textSource(true))}
                  label="Copiar con tiempos"
                />
                {t.hasAudio && (
                  <button
                    onClick={() => setShowRetranscribe((v) => !v)}
                    aria-expanded={showRetranscribe}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-muted',
                      showRetranscribe && 'bg-muted',
                    )}
                  >
                    <RefreshCw className="size-3.5" />
                    Otro modelo
                  </button>
                )}
                {t.hasAudio && (
                  <button
                    onClick={() => setShowDiarize((v) => !v)}
                    aria-expanded={showDiarize}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-muted',
                      showDiarize && 'bg-muted',
                    )}
                  >
                    <Users className="size-3.5" />
                    {speakers.length > 0 ? 'Re-identificar' : 'Identificar hablantes'}
                  </button>
                )}
              </div>
            </div>
          )}
          {ready && showDiarize && (
            <div className="border-b border-border px-5 py-3">
              <p className="mb-2 text-xs text-muted-foreground">
                Distingue quién dice qué sin volver a transcribir
                {t.durationSeconds
                  ? ` (tardará ${formatEstimate(t.durationSeconds * DIARIZATION_SPEED_FACTOR)} aprox.)`
                  : ''}
                . Si sabes cuántas personas hablan, indícalo: acierta más.
                {speakers.length > 0 && ' Los nombres que hayas puesto se perderán.'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <SpeakerCountSelect value={diarizeCount} onChange={setDiarizeCount} disabled={starting} />
                <button
                  onClick={startDiarization}
                  disabled={starting}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {starting ? <Loader2 className="size-3.5 animate-spin" /> : <Users className="size-3.5" />}
                  Identificar
                </button>
              </div>
            </div>
          )}
          {speakers.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
              <span className="text-xs text-muted-foreground">Hablantes:</span>
              <ul className="flex flex-wrap gap-2">
                {speakers.map((sp) => (
                  <SpeakerChip key={sp.name} speaker={sp} onRename={renameSpeaker} />
                ))}
              </ul>
            </div>
          )}
          <div className="max-h-[70vh] overflow-y-auto px-5 py-5">
            {segments.length === 0 && processing && (
              <p className="text-sm text-muted-foreground">
                Esperando los primeros segmentos…
              </p>
            )}
            {segments.length === 0 && ready && !detail && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Cargando transcripción…
              </p>
            )}
            <ul className="flex flex-col gap-1">
              {segments.map((s, i) => {
                const active = i === activeIndex
                return (
                  <li
                    key={i}
                    ref={active ? activeRef : undefined}
                    className={cn(
                      'flex gap-4 rounded-lg px-2 py-2 transition-colors',
                      active && 'bg-accent/60',
                    )}
                  >
                    <div className="w-16 shrink-0 pt-0.5 text-right">
                      {showPlayer ? (
                        <button
                          onClick={() => seek(s.startSeconds)}
                          title="Reproducir desde aquí"
                          className={cn(
                            'inline-flex items-center gap-1 rounded font-mono text-xs text-muted-foreground transition-colors hover:text-foreground',
                            active && 'text-foreground',
                          )}
                        >
                          <Play className="size-2.5" />
                          {s.start}
                        </button>
                      ) : (
                        <span className="font-mono text-xs text-muted-foreground">{s.start}</span>
                      )}
                    </div>
                    <div
                      className={cn(
                        'min-w-0 flex-1 border-l-2 border-border pl-4',
                        s.speaker && speakerColor(speakerIndex.get(s.speaker) ?? 0).border,
                      )}
                    >
                      {s.speaker && s.speaker !== segments[i - 1]?.speaker && (
                        <p
                          className={cn(
                            'mb-1 text-xs font-semibold',
                            speakerColor(speakerIndex.get(s.speaker) ?? 0).text,
                          )}
                        >
                          {s.speaker}
                        </p>
                      )}
                      <p className="text-pretty leading-relaxed text-foreground">
                        {s.text}
                      </p>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </article>
  )
}

export function LibrarySection({ user }: { user: AuthUser }) {
  const [query, setQuery] = useState('')
  const queryClient = useQueryClient()

  const { data: jobs = [] } = useQuery({
    queryKey: ['jobs'],
    queryFn: api.listJobs,
    refetchInterval: 2000,
  })

  const handleDelete = (id: string) => {
    api.deleteJob(id).then(() => queryClient.invalidateQueries({ queryKey: ['jobs'] }))
  }

  const transcriptions = useMemo(() => jobs.map(toViewModel), [jobs])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return transcriptions
    return transcriptions.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.fileName.toLowerCase().includes(q),
    )
  }, [query, transcriptions])

  const ready = transcriptions.filter((t) => t.status === 'listo').length
  const pendingCount = transcriptions.filter((t) => t.status === 'pendiente').length

  return (
    <section className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
      <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-2 font-mono text-xs uppercase tracking-widest text-muted-foreground">
            Paso 02 · Biblioteca
          </p>
          <h1 className="text-pretty text-3xl font-semibold tracking-tight sm:text-4xl">
            Transcripciones de {user.display_name.split(' ')[0]}
          </h1>
          <p className="mt-3 leading-relaxed text-muted-foreground">
            {ready} transcripciones listas
            {pendingCount > 0 && ` · ${pendingCount} sin transcribir`} · cópialas,
            expórtalas, descarga su audio o re-transcríbelas con otro modelo.
          </p>
        </div>
      </div>

      <div className="relative mb-6">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar por título o archivo..."
          className="w-full rounded-full border border-border bg-card py-2.5 pl-10 pr-4 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-6 py-16 text-center">
          <p className="text-sm text-muted-foreground">
            No hay transcripciones que coincidan con tu búsqueda.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((t) => (
            <TranscriptionRow key={t.id} t={t} onDelete={handleDelete} />
          ))}
        </div>
      )}
    </section>
  )
}
