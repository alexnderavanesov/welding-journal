type ShortcutEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'defaultPrevented'>

/** Physical key codes cover layouts; letters also cover keyboards that omit the code. */
function isClipboardShortcut(event: ShortcutEvent, code: string, latin: string, cyrillic: string) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || (!event.ctrlKey && !event.metaKey)) return false
  const key = event.key.toLowerCase()
  return event.code === code || key === latin || key === cyrillic
}

export function isCopyShortcut(event: ShortcutEvent) {
  return isClipboardShortcut(event, 'KeyC', 'c', 'с')
}

export function isPasteShortcut(event: ShortcutEvent) {
  return isClipboardShortcut(event, 'KeyV', 'v', 'м')
}
