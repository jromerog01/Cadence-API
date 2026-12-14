function legacyCopy(text: string): boolean {
  // Fallback for non-secure contexts (e.g. opening the app by LAN IP over
  // plain http), where navigator.clipboard is undefined.
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(ta)
  return ok
}

/**
 * Copies text that may still need to be fetched. Safari drops the user
 * gesture across an `await`, so when the text isn't ready yet it's handed to
 * the clipboard as a pending ClipboardItem (written synchronously inside the
 * click) instead of awaiting first and calling writeText afterwards.
 */
export async function copyText(source: string | (() => Promise<string>)): Promise<void> {
  const getText = typeof source === 'string' ? () => Promise.resolve(source) : source

  if (typeof source !== 'string' && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const blob = getText().then((t) => new Blob([t], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
      return
    } catch {
      // fall through to the simpler paths below
    }
  }

  const text = await getText()
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // fall through
    }
  }
  if (!legacyCopy(text)) throw new Error('clipboard unavailable')
}
