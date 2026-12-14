'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Download, FileAudio, FileCode, FileJson, FileText, FileType, Subtitles } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  exportTranscription,
  type ExportFormat,
} from '@/lib/export-utils'
import type { Transcription } from '@/lib/api/view-models'

const options: { format: ExportFormat; label: string; hint: string; icon: typeof FileText }[] = [
  { format: 'txt', label: 'Texto plano', hint: '.txt', icon: FileText },
  { format: 'md', label: 'Markdown', hint: '.md', icon: FileCode },
  { format: 'json', label: 'JSON', hint: '.json', icon: FileJson },
  { format: 'srt', label: 'Subtítulos SRT', hint: '.srt', icon: Subtitles },
  { format: 'vtt', label: 'Subtítulos VTT', hint: '.vtt', icon: Subtitles },
  { format: 'pdf', label: 'Documento', hint: '.pdf', icon: FileType },
]

export function ExportMenu({ transcription }: { transcription: Transcription }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-muted"
      >
        <Download className="size-3.5" />
        Exportar
        <ChevronDown
          className={cn('size-3.5 transition-transform', open && 'rotate-180')}
        />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-20 mt-2 w-56 overflow-hidden rounded-xl border border-border bg-popover p-1.5 shadow-lg">
          <p className="px-2.5 pb-1 pt-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            Transcripción
          </p>
          {options.map((opt) => {
            const Icon = opt.icon
            return (
              <button
                key={opt.format}
                onClick={() => {
                  setOpen(false)
                  setError(false)
                  exportTranscription(transcription, opt.format).catch(() => setError(true))
                }}
                className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted"
              >
                <Icon className="size-4 text-muted-foreground" />
                <span className="flex-1">{opt.label}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {opt.hint}
                </span>
              </button>
            )
          })}
          <div className="my-1.5 h-px bg-border" />
          <p className="px-2.5 pb-1 pt-0.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            Audio
          </p>
          {transcription.hasAudio ? (
            <a
              href={`/api/jobs/${transcription.id}/audio?download=true`}
              download
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted"
            >
              <FileAudio className="size-4 text-muted-foreground" />
              <span className="flex-1">Audio original</span>
              <span className="font-mono text-xs text-muted-foreground">
                {transcription.fileName.match(/\.[^.]+$/)?.[0] ?? ''}
              </span>
            </a>
          ) : (
            <div
              className="flex w-full cursor-not-allowed items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm text-muted-foreground opacity-60"
              title="Esta transcripción no conserva el audio (importada del iPhone o eliminado por retención)"
            >
              <FileAudio className="size-4" />
              <span className="flex-1">Audio no disponible</span>
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="absolute right-0 top-full z-20 mt-1 w-44 text-right text-xs text-destructive">
          No se pudo exportar. Intenta de nuevo.
        </p>
      )}
    </div>
  )
}
