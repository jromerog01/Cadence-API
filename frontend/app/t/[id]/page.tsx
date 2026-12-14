import { TranscriptPage } from '@/components/transcript-page'

// The app is a static export, so dynamic ids can't be prerendered. A single
// placeholder page is built (out/t/_.html) and Caddy serves it for every
// /t/<id>; the client reads the real id from the URL.
export const dynamicParams = false

export function generateStaticParams() {
  return [{ id: '_' }]
}

export default function Page() {
  return <TranscriptPage />
}
