/** Reserve access during the gesture, while server-backed text is still loading. */
export async function writeDeferredTextToClipboard(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    const blob = text.then(value => new Blob([value], { type: 'text/plain' }))
    // Permission can fail before the browser consumes the deferred item.
    void blob.catch(() => {})
    const write = navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    // A browser may replace a rejected item with a generic clipboard error.
    // Observe the original server result as well, without delaying write().
    await Promise.all([text, write])
    return
  }
  return text.then(value => navigator.clipboard.writeText(value))
}

export async function copyTextToClipboard(value: string) {
  const text = String(value ?? '').trim()
  if (!text) return false

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Some embedded browsers expose Clipboard API but deny writes.
    }
  }

  if (typeof document.execCommand !== 'function') return false
  const previous = document.activeElement
  const input = document.createElement('textarea')
  input.value = text
  input.setAttribute('readonly', '')
  input.style.position = 'fixed'
  input.style.opacity = '0'
  document.body.appendChild(input)
  try {
    input.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    input.remove()
    if (previous instanceof HTMLElement && previous.isConnected && document.activeElement === document.body) previous.focus({ preventScroll: true })
  }
}
