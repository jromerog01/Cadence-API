'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Clock,
  Cpu,
  FileAudio,
  HardDrive,
  Loader2,
  Search,
  Trash2,
  Users,
} from 'lucide-react'
import { ExportMenu } from '@/components/export-menu'
import {
  TranscribeControls,
  rememberSettings,
  useModels,
  usePreferredSettings,
  type TranscribeSettings,
} from '@/components/transcribe-controls'
import {
  CopyButton,
  STAGE_LABELS,
  formatDate,
  transcriptHref,
  useCopyFeedback,
} from '@/components/transcript-shared'
import { api, type AuthUser } from '@/lib/api/client'
import { formatBytes, toViewModel, transcriptText, type Transcription } from '@/lib/api/view-models'

function TranscriptionRow({ t, onDelete }: { t: Transcription; onDelete: (id: string) => void }) {
  const queryClient = useQueryClient()
  const [copyState, copy] = useCopyFeedback()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const pending = t.status === 'pendiente'
  const processing = t.status === 'procesando'
  const errored = t.status === 'error'
  const ready = t.status === 'listo'
  const href = transcriptHref(t.id)

  // Pending/failed jobs get the model picker right in the row; everything
  // else (re-transcribing, speakers, player…) lives on the transcript page.
  const { data: models = [] } = useModels()
  const prefs = usePreferredSettings(models)
  const [choice, setChoice] = useState<TranscribeSettings | null>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  useEffect(() => {
    if (choice || !prefs) return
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
      .then(() => queryClient.invalidateQueries({ queryKey: ['jobs'] }))
      .catch((err: Error) => setStartError(err.message))
      .finally(() => setStarting(false))
  }
  const showPicker = (pending || errored) && t.hasAudio && choice

  // The list endpoint has no segment text; copying fetches the detail once
  // (and leaves it cached for the transcript page).
  const textSource = () =>
    queryClient
      .fetchQuery({
        queryKey: ['job', t.id],
        queryFn: () => api.getJob(t.id).then(toViewModel),
        staleTime: 30_000,
      })
      .then((d) => transcriptText(d))

  useEffect(() => {
    if (!confirmDelete) return
    const id = setTimeout(() => setConfirmDelete(false), 3000)
    return () => clearTimeout(id)
  }, [confirmDelete])

  return (
    // No overflow-hidden: it would clip the export dropdown.
    <article className="group rounded-xl border border-border bg-card transition-colors hover:border-ring/40">
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <a href={href} className="flex min-w-0 flex-1 items-start gap-4 sm:items-center">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <FileAudio className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="min-w-0 text-pretty break-words text-base font-semibold tracking-tight group-hover:underline group-hover:underline-offset-4">
                {t.title}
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
                <span className="rounded-full bg-accent px-2 py-0.5 font-mono text-[11px] text-accent-foreground">
                  sin transcribir
                </span>
              )}
              {errored && (
                <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 font-mono text-[11px] text-destructive">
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
              {t.sizeBytes != null && (
                <span className="inline-flex items-center gap-1">
                  <HardDrive className="size-3" />
                  {formatBytes(t.sizeBytes)}
                </span>
              )}
              {!pending && <span>{t.words.toLocaleString('es')} palabras</span>}
              {!pending && (
                <span className="inline-flex items-center gap-1" title="Modelo usado">
                  <Cpu className="size-3" />
                  {t.model}
                </span>
              )}
              {t.diarize && ready && (
                <span className="inline-flex items-center gap-1" title="Con hablantes identificados">
                  <Users className="size-3" />
                  hablantes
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
        </a>

        <div className="flex shrink-0 items-center gap-2">
          {ready && (
            <CopyButton
              state={copyState}
              onClick={() => copy(textSource)}
              label="Copiar"
              compact
              className="max-sm:px-2.5"
            />
          )}
          {ready && <ExportMenu transcription={t} />}
          <a
            href={href}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Abrir
            <ArrowRight className="size-3.5" />
          </a>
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
          {showPicker && choice && (
            <TranscribeControls
              models={models}
              value={choice}
              onChange={setChoice}
              durationSeconds={t.durationSeconds}
              onSubmit={startTranscription}
              submitting={starting}
              submitLabel={pending ? 'Transcribir' : 'Reintentar'}
            />
          )}
          {startError && <p className="mt-2 text-xs text-destructive">{startError}</p>}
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
      (t) => t.title.toLowerCase().includes(q) || t.fileName.toLowerCase().includes(q),
    )
  }, [query, transcriptions])

  const ready = transcriptions.filter((t) => t.status === 'listo').length
  const pendingCount = transcriptions.filter((t) => t.status === 'pendiente').length

  return (
    <section className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
      <div className="mb-8">
        <p className="mb-2 font-mono text-xs uppercase tracking-widest text-muted-foreground">
          Paso 02 · Biblioteca
        </p>
        <h1 className="text-pretty text-3xl font-semibold tracking-tight sm:text-4xl">
          Transcripciones de {user.display_name.split(' ')[0]}
        </h1>
        <p className="mt-3 leading-relaxed text-muted-foreground">
          {ready} transcripciones listas
          {pendingCount > 0 && ` · ${pendingCount} sin transcribir`} · abre cualquiera para
          escucharla, ver sus detalles o identificar quién habla.
        </p>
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
            {transcriptions.length === 0
              ? 'Todavía no tienes transcripciones. Sube un audio para empezar.'
              : 'No hay transcripciones que coincidan con tu búsqueda.'}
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
