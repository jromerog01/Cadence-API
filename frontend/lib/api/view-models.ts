import type { Job } from '@/lib/api/client'

export type TranscriptSegment = {
  start: string
  startSeconds: number
  endSeconds: number
  speaker: string
  text: string
}

export type Transcription = {
  id: string
  title: string
  fileName: string
  createdAt: string
  duration: string
  language: string
  words: number
  status: 'pendiente' | 'listo' | 'procesando' | 'error'
  model: string
  languageCode: string | null
  durationSeconds: number | null
  errorMessage?: string | null
  progress: number
  stage: string | null
  hasAudio: boolean
  sizeBytes: number | null
  startedAt: string | null
  finishedAt: string | null
  diarize: boolean
  numSpeakers: number | null
  segments: TranscriptSegment[]
}

export function formatDuration(totalSeconds: number | null): string {
  if (totalSeconds == null || Number.isNaN(totalSeconds)) return '--:--'
  const seconds = Math.round(totalSeconds)
  const minutes = Math.floor(seconds / 60)
  const remaining = seconds % 60
  return `${minutes.toString().padStart(2, '0')}:${remaining.toString().padStart(2, '0')}`
}

function statusOf(job: Job): Transcription['status'] {
  if (job.status === 'done') return 'listo'
  if (job.status === 'error') return 'error'
  if (job.status === 'pending') return 'pendiente'
  return 'procesando'
}

export function toViewModel(job: Job): Transcription {
  // The jobs list endpoint doesn't include segments (too expensive to load
  // for every row), so word_count comes from the backend; the segments
  // fallback only kicks in on the job detail view, which does include them.
  const words =
    job.word_count ??
    job.segments.reduce((count, s) => count + s.text.split(/\s+/).filter(Boolean).length, 0)
  return {
    id: job.id,
    title: job.original_filename.replace(/\.[^/.]+$/, ''),
    fileName: job.original_filename,
    createdAt: job.created_at,
    duration: formatDuration(job.duration_seconds),
    language: job.detected_language ?? job.language ?? 'Detectando…',
    words,
    status: statusOf(job),
    model: job.model,
    languageCode: job.language,
    durationSeconds: job.duration_seconds,
    errorMessage: job.error_message,
    progress: job.progress,
    stage: job.stage,
    hasAudio: job.has_audio,
    sizeBytes: job.size_bytes,
    startedAt: job.started_at,
    finishedAt: job.finished_at,
    diarize: job.diarize,
    numSpeakers: job.num_speakers,
    segments: job.segments.map((s) => ({
      start: formatDuration(s.start_seconds),
      startSeconds: s.start_seconds,
      endSeconds: s.end_seconds,
      speaker: s.speaker ?? '',
      text: s.text,
    })),
  }
}

/** Plain transcript text for the clipboard: paragraphs only, optionally
 * prefixed with [mm:ss] like the TXT export. */
export function transcriptText(t: Transcription, withTimestamps = false): string {
  return t.segments
    .map((s) => {
      const text = s.text.trim()
      const speaker = s.speaker ? `${s.speaker}: ` : ''
      return withTimestamps ? `[${s.start}] ${speaker}${text}` : `${speaker}${text}`
    })
    .join('\n\n')
}

export type SpeakerSummary = { name: string; seconds: number; share: number; color: number }

/** Speakers in order of first appearance, with how long each one talked. */
export function speakerSummary(t: Transcription): SpeakerSummary[] {
  const order: string[] = []
  const seconds = new Map<string, number>()
  for (const s of t.segments) {
    if (!s.speaker) continue
    if (!seconds.has(s.speaker)) order.push(s.speaker)
    seconds.set(s.speaker, (seconds.get(s.speaker) ?? 0) + (s.endSeconds - s.startSeconds))
  }
  const total = [...seconds.values()].reduce((a, b) => a + b, 0) || 1
  return order.map((name, i) => ({
    name,
    seconds: seconds.get(name)!,
    share: seconds.get(name)! / total,
    color: i,
  }))
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** 654.2 → "10 min 54 s"; 3725 → "1 h 2 min". */
export function formatLongDuration(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) return '—'
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h) return `${h} h ${m} min`
  if (m) return `${m} min ${sec} s`
  return `${sec} s`
}

export function languageName(code: string | null | undefined): string {
  if (!code) return '—'
  try {
    const name = new Intl.DisplayNames(['es'], { type: 'language' }).of(code)
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : code
  } catch {
    return code
  }
}
