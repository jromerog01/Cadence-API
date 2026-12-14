'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  Check,
  FileAudio,
  Loader2,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { api, type WhisperModel } from '@/lib/api/client'
import { useJobProgress } from '@/lib/hooks/useJobProgress'
import { probeAudioDuration } from '@/lib/audio'
import {
  TranscribeControls,
  estimateSeconds,
  formatEstimate,
  rememberSettings,
  useModels,
  usePreferredSettings,
  type TranscribeSettings,
} from '@/components/transcribe-controls'

// uploading → ready (audio stored, waiting for the user to pick a model)
// → starting → transcribing → done | error
type Stage = 'uploading' | 'ready' | 'starting' | 'transcribing' | 'done' | 'error'

type UploadItem = {
  id: string
  name: string
  size: string
  progress: number
  stage: Stage
  jobId?: string
  durationSeconds?: number | null
  estimatedSeconds?: number | null
  settings: TranscribeSettings
  diarizing?: boolean
  error?: string
}

const stageLabel: Record<Stage, string> = {
  uploading: 'Subiendo',
  ready: 'Subido',
  starting: 'Iniciando',
  transcribing: 'Transcribiendo',
  done: 'Listo',
  error: 'Error',
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function UploadRow({
  item,
  models,
  onUpdate,
  onStart,
  onRemove,
}: {
  item: UploadItem
  models: WhisperModel[]
  onUpdate: (id: string, patch: Partial<UploadItem>) => void
  onStart: (item: UploadItem) => void
  onRemove: (id: string) => void
}) {
  useJobProgress(
    item.stage === 'transcribing' ? item.jobId : undefined,
    (update) => {
      if (update.status === 'done') {
        onUpdate(item.id, { stage: 'done', progress: 100 })
      } else if (update.status === 'error') {
        onUpdate(item.id, { stage: 'error', error: 'La transcripción falló; puedes reintentar con otro modelo.' })
      } else {
        onUpdate(item.id, {
          progress: Math.round(update.progress * 100),
          diarizing: update.stage === 'diarizing',
        })
      }
    },
  )

  const busy = item.stage === 'uploading' || item.stage === 'starting' || item.stage === 'transcribing'
  const showBar = item.stage !== 'ready'
  // A failed transcription keeps its audio on the server, so it can be
  // retried with another model; a failed upload can't.
  const canRetry = item.stage === 'error' && item.jobId

  return (
    <li className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-3">
        <div
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            item.stage === 'done'
              ? 'bg-accent text-accent-foreground'
              : item.stage === 'error'
                ? 'bg-destructive/10 text-destructive'
                : 'bg-muted text-muted-foreground',
          )}
        >
          {item.stage === 'done' ? (
            <Check className="size-4" />
          ) : item.stage === 'error' ? (
            <AlertTriangle className="size-4" />
          ) : (
            <AudioLines className="size-4" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <p className="truncate text-sm font-medium">{item.name}</p>
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {item.size}
              {item.stage === 'ready' && ' · subido'}
            </span>
          </div>

          {showBar && (
            <div className="mt-2 flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-300',
                    item.stage === 'done'
                      ? 'bg-accent'
                      : item.stage === 'error'
                        ? 'bg-destructive'
                        : 'bg-primary',
                  )}
                  style={{ width: `${item.progress}%` }}
                />
              </div>
              <span className="flex w-32 shrink-0 items-center justify-end gap-1.5 font-mono text-xs text-muted-foreground">
                {busy && <Loader2 className="size-3 animate-spin" />}
                {item.stage === 'transcribing' && item.diarizing ? 'Hablantes' : stageLabel[item.stage]}
                {busy && ` ${Math.round(item.progress)}%`}
              </span>
            </div>
          )}
          {item.stage === 'transcribing' && (
            <p className="mt-1 text-right font-mono text-[11px] text-muted-foreground">
              {item.settings.model}
              {item.settings.diarize && ' + hablantes'}
              {item.estimatedSeconds != null && ` · estimado ${formatEstimate(item.estimatedSeconds)}`}
            </p>
          )}
          {item.stage === 'error' && item.error && (
            <p className="mt-1 text-xs text-destructive">{item.error}</p>
          )}
        </div>

        {item.jobId && item.stage !== 'uploading' && (
          <a
            href={`/t/${item.jobId}`}
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Abrir
            <ArrowRight className="size-3" />
          </a>
        )}
        <button
          onClick={() => onRemove(item.id)}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={`Quitar ${item.name} de esta lista`}
          title="Quitar de la lista (el audio subido se queda en Transcripciones)"
        >
          <X className="size-4" />
        </button>
      </div>

      {(item.stage === 'ready' || item.stage === 'starting' || canRetry) && (
        <TranscribeControls
          className="mt-3 border-t border-border pt-3 sm:pl-12"
          models={models}
          value={item.settings}
          onChange={(settings) => onUpdate(item.id, { settings })}
          durationSeconds={item.durationSeconds}
          onSubmit={() => onStart(item)}
          submitting={item.stage === 'starting'}
          submitLabel={canRetry ? 'Reintentar' : 'Transcribir'}
        />
      )}
    </li>
  )
}

export function UploadSection({ onViewLibrary }: { onViewLibrary: () => void }) {
  const [items, setItems] = useState<UploadItem[]>([])
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const queryClient = useQueryClient()

  const { data: models = [] } = useModels()
  const prefs = usePreferredSettings(models)
  const itemsRef = useRef(items)
  useEffect(() => {
    itemsRef.current = items
  }, [items])

  const updateItem = useCallback((id: string, patch: Partial<UploadItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }, [])

  const removeItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id))
  }, [])

  const startTranscription = useCallback(
    (item: UploadItem) => {
      if (!item.jobId) return
      updateItem(item.id, { stage: 'starting', error: undefined })
      const { settings } = item
      rememberSettings(settings)
      api
        .transcribe(item.jobId, {
          model: settings.model,
          language: settings.language || null,
          diarize: settings.diarize,
          num_speakers: settings.diarize ? settings.numSpeakers : null,
        })
        .then((job) => {
          updateItem(item.id, {
            stage: 'transcribing',
            progress: Math.round(job.progress * 100),
            estimatedSeconds: estimateSeconds(
              settings,
              models.find((m) => m.name === settings.model),
              item.durationSeconds,
            ),
          })
          queryClient.invalidateQueries({ queryKey: ['jobs'] })
        })
        .catch((err: Error) => updateItem(item.id, { stage: 'error', error: err.message }))
    },
    [models, updateItem, queryClient],
  )

  const startUpload = useCallback(
    (item: UploadItem, file: File) => {
      api
        .uploadJob(file, { start: false }, (pct) => updateItem(item.id, { progress: pct }))
        .then((job) => {
          // Keep the browser's duration if ffprobe couldn't read one.
          const current = itemsRef.current.find((it) => it.id === item.id)
          updateItem(item.id, {
            jobId: job.id,
            stage: 'ready',
            progress: 0,
            durationSeconds: job.duration_seconds ?? current?.durationSeconds ?? null,
          })
          queryClient.invalidateQueries({ queryKey: ['jobs'] })
        })
        .catch((err: Error) => {
          updateItem(item.id, { stage: 'error', error: err.message })
        })
    },
    [updateItem, queryClient],
  )

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const audio = Array.from(files).filter((f) =>
        /\.(mp3|wav|m4a|ogg|opus|flac|webm|mp4)$/i.test(f.name),
      )
      const next = audio.map((f) => ({
        item: {
          id: crypto.randomUUID(),
          name: f.name,
          size: formatSize(f.size),
          progress: 0,
          stage: 'uploading' as Stage,
          settings: prefs ?? {
            model: models.find((m) => m.default)?.name ?? models[0]?.name ?? 'small',
            language: '',
            diarize: false,
            numSpeakers: null,
          },
        },
        file: f,
      }))
      setItems((prev) => [...next.map((n) => n.item), ...prev])
      next.forEach(({ item, file }) => {
        startUpload(item, file)
        // Shown in the model picker as an estimate per model, before the
        // server has probed the file.
        probeAudioDuration(file).then((duration) => {
          if (duration) {
            setItems((prev) =>
              prev.map((it) =>
                it.id === item.id && it.durationSeconds == null
                  ? { ...it, durationSeconds: duration }
                  : it,
              ),
            )
          }
        })
      })
    },
    [startUpload, prefs, models],
  )

  const readyItems = items.filter((it) => it.stage === 'ready')
  const activeCount = items.filter((it) =>
    ['uploading', 'starting', 'transcribing'].includes(it.stage),
  ).length

  return (
    <section className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
      <div className="mb-8 max-w-xl">
        <p className="mb-2 font-mono text-xs uppercase tracking-widest text-muted-foreground">
          Paso 01 · Subida
        </p>
        <h1 className="text-pretty text-3xl font-semibold tracking-tight sm:text-4xl">
          Sube un audio, elige el modelo y transcribe.
        </h1>
        <p className="mt-3 leading-relaxed text-muted-foreground">
          Los audios se suben primero; nada se transcribe hasta que elijas el
          modelo y le des a <span className="font-medium text-foreground">Transcribir</span>.
          Cada modelo muestra cuánto tardaría con tu audio.
        </p>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          addFiles(e.dataTransfer.files)
        }}
        className={cn(
          'group relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-14 text-center transition-colors',
          dragging
            ? 'border-ring bg-accent/30'
            : 'border-border bg-card hover:border-ring/60',
        )}
      >
        <div className="flex size-14 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <UploadCloud className="size-6" />
        </div>
        <p className="mt-4 text-base font-medium">
          Arrastra tus audios aquí
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          MP3, WAV, M4A, OGG, OPUS, FLAC, WEBM, MP4 · hasta 500 MB por archivo
        </p>
        <button
          onClick={() => inputRef.current?.click()}
          className="mt-5 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          <FileAudio className="size-4" />
          Seleccionar archivos
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.ogg,.opus,.flac,.webm,.mp4"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {items.length > 0 && (
        <div className="mt-10">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">
              Tus audios{' '}
              <span className="font-mono font-normal text-muted-foreground">
                ({readyItems.length} por transcribir · {activeCount} en proceso)
              </span>
            </h2>
            <div className="flex items-center gap-3">
              {readyItems.length > 1 && (
                <button
                  onClick={() => readyItems.forEach(startTranscription)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <Sparkles className="size-3.5" />
                  Transcribir todos ({readyItems.length})
                </button>
              )}
              <button
                onClick={onViewLibrary}
                className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Ver transcripciones
              </button>
            </div>
          </div>

          <ul className="flex flex-col gap-3">
            {items.map((it) => (
              <UploadRow
                key={it.id}
                item={it}
                models={models}
                onUpdate={updateItem}
                onStart={startTranscription}
                onRemove={removeItem}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
