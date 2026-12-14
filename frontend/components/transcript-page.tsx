'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  FileAudio,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { AppShell, viewHref } from '@/components/app-shell'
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
import {
  CopyButton,
  STAGE_LABELS,
  SpeakerChip,
  formatDateTime,
  pillButton,
  speakerColor,
  useCopyFeedback,
} from '@/components/transcript-shared'
import { api, type MediaDetails } from '@/lib/api/client'
import {
  formatBytes,
  formatLongDuration,
  languageName,
  speakerSummary,
  toViewModel,
  transcriptText,
  type Transcription,
} from '@/lib/api/view-models'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function idFromUrl(): string | null {
  const match = window.location.pathname.match(/^\/t\/([^/]+)\/?$/)
  const id = match ? decodeURIComponent(match[1]) : null
  return id && UUID_RE.test(id) ? id : null
}

export function TranscriptPage() {
  const [id, setId] = useState<string | null | undefined>(undefined)
  useEffect(() => setId(idFromUrl()), [])

  return (
    <AppShell view={null}>
      {() =>
        id === undefined ? null : id === null ? (
          <NotFound />
        ) : (
          <TranscriptDetail id={id} />
        )
      }
    </AppShell>
  )
}

function NotFound() {
  return (
    <section className="mx-auto max-w-3xl px-5 py-20 text-center sm:px-8">
      <p className="text-lg font-semibold">No encontramos esta transcripción</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Puede que se haya eliminado o que el enlace esté incompleto.
      </p>
      <a href={viewHref('library')} className={cn(pillButton, 'mt-6')}>
        <ArrowLeft className="size-3.5" />
        Ir a mis transcripciones
      </a>
    </section>
  )
}

function highlight(text: string, query: string): ReactNode {
  if (!query) return text
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  const parts: ReactNode[] = []
  let from = 0
  let at = lower.indexOf(q)
  while (at !== -1) {
    if (at > from) parts.push(text.slice(from, at))
    parts.push(
      <mark key={at} className="rounded bg-amber-200/80 px-0.5 text-foreground dark:bg-amber-500/40">
        {text.slice(at, at + q.length)}
      </mark>,
    )
    from = at + q.length
    at = lower.indexOf(q, from)
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

function channelsLabel(media: MediaDetails | undefined): string {
  if (!media?.channels) return '—'
  if (media.channels === 1) return 'Mono'
  if (media.channels === 2) return 'Estéreo'
  return `${media.channels} canales${media.channel_layout ? ` (${media.channel_layout})` : ''}`
}

function DetailRow({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2" title={hint}>
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right text-sm font-medium">{value}</dd>
    </div>
  )
}

function DetailsPanel({ t, media, mediaLoading }: { t: Transcription; media?: MediaDetails; mediaLoading: boolean }) {
  const processingSeconds =
    t.startedAt && t.finishedAt
      ? (new Date(t.finishedAt).getTime() - new Date(t.startedAt).getTime()) / 1000
      : null
  const rawSpeed =
    processingSeconds && t.durationSeconds ? processingSeconds / t.durationSeconds : null
  // Speakers identified on an old transcript before 2026-12-14 overwrote
  // finished_at, leaving start/finish days apart; don't report that as time.
  const plausible = rawSpeed == null || rawSpeed < 10
  const speed = plausible ? rawSpeed : null
  const wpm =
    t.words && t.durationSeconds ? Math.round(t.words / (t.durationSeconds / 60)) : null
  const speakers = speakerSummary(t).length
  const ext = t.fileName.match(/\.([^.]+)$/)?.[1]?.toUpperCase()
  const dash = mediaLoading ? '…' : '—'

  return (
    <aside className="flex flex-col gap-5">
      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="mb-1 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
          Audio
        </h2>
        <dl className="divide-y divide-border">
          <DetailRow label="Archivo" value={t.fileName} hint={t.fileName} />
          <DetailRow label="Duración" value={formatLongDuration(media?.duration_seconds ?? t.durationSeconds)} />
          <DetailRow label="Peso" value={formatBytes(media?.size_bytes ?? t.sizeBytes)} />
          <DetailRow
            label="Formato"
            value={[ext, media?.codec_name?.toUpperCase()].filter(Boolean).join(' · ') || dash}
            hint={[media?.container, media?.codec].filter(Boolean).join(' — ') || undefined}
          />
          <DetailRow
            label="Bitrate"
            value={media?.bit_rate ? `${Math.round(media.bit_rate / 1000)} kbps` : dash}
          />
          <DetailRow
            label="Muestreo"
            value={media?.sample_rate ? `${(media.sample_rate / 1000).toLocaleString('es')} kHz` : dash}
          />
          <DetailRow label="Canales" value={media ? channelsLabel(media) : dash} />
          <DetailRow label="Subido" value={formatDateTime(t.createdAt)} />
        </dl>
        {!t.hasAudio && (
          <p className="mt-3 text-xs text-muted-foreground">
            El audio original ya no está guardado en el servidor.
          </p>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="mb-1 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
          Transcripción
        </h2>
        <dl className="divide-y divide-border">
          <DetailRow label="Modelo" value={t.model} />
          <DetailRow
            label="Idioma"
            value={
              t.language === 'Detectando…'
                ? t.languageCode
                  ? languageName(t.languageCode)
                  : 'automático'
                : languageName(t.language)
            }
          />
          <DetailRow label="Palabras" value={t.status === 'listo' ? t.words.toLocaleString('es') : '—'} />
          <DetailRow label="Ritmo" value={wpm && t.status === 'listo' ? `${wpm} palabras/min` : '—'} />
          <DetailRow
            label="Hablantes"
            value={speakers ? speakers : t.diarize ? 'sin identificar' : 'no identificados'}
          />
          <DetailRow label="Párrafos" value={t.segments.length || '—'} />
          <DetailRow label="Terminada" value={t.status === 'listo' ? formatDateTime(t.finishedAt) : '—'} />
          <DetailRow
            label="Tardó"
            value={
              processingSeconds != null && t.status === 'listo' && plausible
                ? `${formatLongDuration(processingSeconds)}${speed ? ` (${speed.toFixed(2)}×)` : ''}`
                : '—'
            }
            hint="Tiempo de procesamiento en el servidor; entre paréntesis, relativo a la duración del audio"
          />
        </dl>
      </section>
    </aside>
  )
}

function TranscriptDetail({ id }: { id: string }) {
  const queryClient = useQueryClient()
  const { data: t, error, isLoading } = useQuery({
    queryKey: ['job', id],
    queryFn: () => api.getJob(id).then(toViewModel),
    refetchInterval: (q) => {
      const s = q.state.data?.status
      return s === 'procesando' ? 2000 : false
    },
    retry: false,
  })
  const { data: media, isLoading: mediaLoading } = useQuery({
    queryKey: ['job-media', id],
    queryFn: () => api.getMedia(id),
    enabled: !!t?.hasAudio,
    staleTime: Infinity,
    retry: false,
  })

  useEffect(() => {
    if (t) document.title = `${t.title} · Cadence`
  }, [t])

  if (isLoading) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    )
  }
  if (error || !t) return <NotFound />
  return <TranscriptBody t={t} media={media} mediaLoading={mediaLoading && t.hasAudio} onChanged={() => {
    queryClient.invalidateQueries({ queryKey: ['job', id] })
    queryClient.invalidateQueries({ queryKey: ['jobs'] })
  }} />
}

function TranscriptBody({
  t,
  media,
  mediaLoading,
  onChanged,
}: {
  t: Transcription
  media?: MediaDetails
  mediaLoading: boolean
  onChanged: () => void
}) {
  const queryClient = useQueryClient()
  const pending = t.status === 'pendiente'
  const processing = t.status === 'procesando'
  const errored = t.status === 'error'
  const ready = t.status === 'listo'

  const [copyState, copy] = useCopyFeedback()
  const [copyTsState, copyTs] = useCopyFeedback()

  // Player ↔ transcript sync
  const audioRef = useRef<HTMLAudioElement>(null)
  const activeRef = useRef<HTMLLIElement>(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [follow, setFollow] = useState(true)
  const segments = t.segments
  const activeIndex =
    playing || currentTime > 0
      ? segments.findIndex((s) => currentTime >= s.startSeconds && currentTime < s.endSeconds)
      : -1
  useEffect(() => {
    if (playing && follow && activeRef.current) {
      activeRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [activeIndex, playing, follow])
  const seek = (seconds: number) => {
    const audio = audioRef.current
    if (!audio) return
    audio.currentTime = seconds
    void audio.play().catch(() => {})
  }

  // Speakers
  const speakers = useMemo(() => speakerSummary(t), [t])
  const speakerIndex = useMemo(() => new Map(speakers.map((sp) => [sp.name, sp.color])), [speakers])
  const renameSpeaker = (oldName: string, newName: string) =>
    api.renameSpeaker(t.id, oldName, newName).then((job) => {
      queryClient.setQueryData(['job', t.id], toViewModel(job))
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
    })

  // Transcribe / re-transcribe / identify speakers
  const { data: models = [] } = useModels()
  const prefs = usePreferredSettings(models)
  const [panel, setPanel] = useState<'none' | 'retranscribe' | 'diarize'>('none')
  const [choice, setChoice] = useState<TranscribeSettings | null>(null)
  const [diarizeCount, setDiarizeCount] = useState<number | null>(t.numSpeakers)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  useEffect(() => {
    if (choice || !prefs) return
    setChoice({ ...prefs, language: t.languageCode ?? prefs.language })
  }, [prefs, choice, t.languageCode])

  const run = (p: Promise<unknown>) => {
    setStarting(true)
    setStartError(null)
    p.then(() => {
      setPanel('none')
      onChanged()
    })
      .catch((err: Error) => setStartError(err.message))
      .finally(() => setStarting(false))
  }
  const startTranscription = () => {
    if (!choice) return
    rememberSettings(choice)
    run(
      api.transcribe(t.id, {
        model: choice.model,
        language: choice.language || null,
        diarize: choice.diarize,
        num_speakers: choice.diarize ? choice.numSpeakers : null,
      }),
    )
  }
  const showPicker = (pending || errored || (ready && panel === 'retranscribe')) && t.hasAudio && choice

  // Delete (two-step)
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => {
    if (!confirmDelete) return
    const timer = setTimeout(() => setConfirmDelete(false), 3000)
    return () => clearTimeout(timer)
  }, [confirmDelete])
  const remove = () =>
    api.deleteJob(t.id).then(() => window.location.assign(viewHref('library')))

  // Search inside the transcript
  const [query, setQuery] = useState('')
  const q = query.trim()
  const matches = useMemo(
    () => (q ? segments.filter((s) => s.text.toLowerCase().includes(q.toLowerCase())).length : 0),
    [segments, q],
  )

  return (
    <section className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-10">
      <a
        href={viewHref('library')}
        className="mb-5 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Transcripciones
      </a>

      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <FileAudio className="size-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-pretty break-words text-2xl font-semibold tracking-tight sm:text-3xl">
              {t.title}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
              <span>{formatLongDuration(t.durationSeconds)}</span>
              <span>{formatBytes(t.sizeBytes)}</span>
              {ready && <span>{t.words.toLocaleString('es')} palabras</span>}
              {speakers.length > 0 && <span>{speakers.length} hablantes</span>}
              <span>{formatDateTime(t.createdAt)}</span>
              {pending && (
                <span className="rounded-full bg-accent px-2 py-0.5 text-accent-foreground">sin transcribir</span>
              )}
              {processing && (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5">
                  <Loader2 className="size-3 animate-spin" />
                  {t.stage && STAGE_LABELS[t.stage] ? STAGE_LABELS[t.stage] : 'en cola'} ·{' '}
                  {Math.round(t.progress * 100)}%
                </span>
              )}
              {errored && (
                <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-destructive">
                  <AlertCircle className="size-3" /> error
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ready && <CopyButton state={copyState} onClick={() => copy(transcriptText(t))} label="Copiar" />}
          {ready && (
            <CopyButton state={copyTsState} onClick={() => copyTs(transcriptText(t, true))} label="Con tiempos" />
          )}
          {ready && <ExportMenu transcription={t} />}
          {ready && t.hasAudio && (
            <button
              onClick={() => setPanel((p) => (p === 'retranscribe' ? 'none' : 'retranscribe'))}
              aria-expanded={panel === 'retranscribe'}
              className={cn(pillButton, panel === 'retranscribe' && 'bg-muted')}
            >
              <RefreshCw className="size-3.5" />
              Otro modelo
            </button>
          )}
          {ready && t.hasAudio && (
            <button
              onClick={() => setPanel((p) => (p === 'diarize' ? 'none' : 'diarize'))}
              aria-expanded={panel === 'diarize'}
              className={cn(pillButton, panel === 'diarize' && 'bg-muted')}
            >
              <Users className="size-3.5" />
              {speakers.length > 0 ? 'Re-identificar' : 'Identificar hablantes'}
            </button>
          )}
          {confirmDelete ? (
            <button
              onClick={remove}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-destructive px-3 text-sm font-medium text-white hover:bg-destructive/90"
            >
              <Trash2 className="size-3.5" />
              {processing ? '¿Cancelar?' : '¿Eliminar?'}
            </button>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              aria-label="Eliminar transcripción"
              title={processing ? 'Cancelar' : 'Eliminar'}
              className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      </div>

      {ready && t.errorMessage && (
        <p className="mb-4 flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" />
          {t.errorMessage}
        </p>
      )}
      {errored && t.errorMessage && (
        <p className="mb-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{t.errorMessage}</p>
      )}

      {/* Action panels */}
      {(showPicker || (ready && panel === 'diarize') || startError) && (
        <div className="mb-6 rounded-xl border border-border bg-card p-5">
          {ready && panel === 'retranscribe' && (
            <p className="mb-3 text-sm text-muted-foreground">
              Se volverá a transcribir con el modelo que elijas y{' '}
              <span className="font-medium text-foreground">se reemplazará la transcripción actual</span>.
            </p>
          )}
          {pending && (
            <p className="mb-3 text-sm text-muted-foreground">
              Este audio todavía no se ha transcrito. Elige el modelo y dale a Transcribir.
            </p>
          )}
          {showPicker && choice && (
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
          {ready && panel === 'diarize' && (
            <>
              <p className="mb-3 text-sm text-muted-foreground">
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
                  onClick={() => run(api.diarize(t.id, diarizeCount))}
                  disabled={starting}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {starting ? <Loader2 className="size-3.5 animate-spin" /> : <Users className="size-3.5" />}
                  Identificar
                </button>
              </div>
            </>
          )}
          {startError && <p className="mt-2 text-sm text-destructive">{startError}</p>}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Transcript */}
        <div className="min-w-0">
          {(ready || processing) && t.hasAudio && (
            <div className="sticky top-16 z-20 -mx-1 mb-4 rounded-xl border border-border bg-card/95 p-3 shadow-sm backdrop-blur max-sm:top-28">
              <audio
                ref={audioRef}
                controls
                preload="metadata"
                src={`/api/jobs/${t.id}/audio`}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                className="h-10 w-full"
              />
              <label className="mt-2 flex cursor-pointer items-center gap-2 px-1 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={follow}
                  onChange={(e) => setFollow(e.target.checked)}
                  className="size-3"
                />
                Seguir el audio en el texto
              </label>
            </div>
          )}

          {speakers.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Hablantes:</span>
              <ul className="flex flex-wrap gap-2">
                {speakers.map((sp) => (
                  <SpeakerChip key={sp.name} speaker={sp} onRename={renameSpeaker} />
                ))}
              </ul>
            </div>
          )}

          {segments.length > 0 && (
            <div className="relative mb-4">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar en la transcripción…"
                className="w-full rounded-full border border-border bg-card py-2 pl-10 pr-24 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
              />
              {q && (
                <span className="absolute right-10 top-1/2 -translate-y-1/2 font-mono text-[11px] text-muted-foreground">
                  {matches} {matches === 1 ? 'párrafo' : 'párrafos'}
                </span>
              )}
              {q && (
                <button
                  onClick={() => setQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          )}

          <div className="rounded-xl border border-border bg-card px-3 py-4 sm:px-5">
            {segments.length === 0 && (
              <p className="px-2 py-8 text-center text-sm text-muted-foreground">
                {processing
                  ? 'Esperando los primeros segmentos…'
                  : pending
                    ? 'Aún no hay transcripción.'
                    : errored
                      ? 'La transcripción falló; puedes reintentar con otro modelo.'
                      : 'Esta transcripción está vacía.'}
              </p>
            )}
            <ul className="flex flex-col gap-1">
              {segments.map((s, i) => {
                const active = i === activeIndex
                const dim = q && !s.text.toLowerCase().includes(q.toLowerCase())
                const color = s.speaker ? speakerColor(speakerIndex.get(s.speaker) ?? 0) : null
                return (
                  <li
                    key={i}
                    ref={active ? activeRef : undefined}
                    className={cn(
                      'flex gap-3 rounded-lg px-2 py-2 transition-colors sm:gap-4',
                      active && 'bg-accent/60',
                      dim && 'opacity-35',
                    )}
                  >
                    <div className="w-14 shrink-0 pt-0.5 text-right sm:w-16">
                      {t.hasAudio && ready ? (
                        <button
                          onClick={() => seek(s.startSeconds)}
                          title="Reproducir desde aquí"
                          className={cn(
                            'inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground',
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
                    <div className={cn('min-w-0 flex-1 border-l-2 border-border pl-4', color?.border)}>
                      {s.speaker && s.speaker !== segments[i - 1]?.speaker && (
                        <p className={cn('mb-1 text-xs font-semibold', color?.text)}>{s.speaker}</p>
                      )}
                      <p className="text-pretty leading-relaxed text-foreground">{highlight(s.text, q)}</p>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>

        <DetailsPanel t={t} media={media} mediaLoading={mediaLoading} />
      </div>
    </section>
  )
}
