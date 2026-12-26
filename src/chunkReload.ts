const RELOAD_KEY = 'kriegspiel:chunk-reload'

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    message.includes('Unable to preload CSS')
    || message.includes('Failed to fetch dynamically imported module')
    || message.includes('Importing a module script failed')
    || message.includes('error loading dynamically imported module')
    || message.includes('__vccOpts')
    || message.includes("Couldn't resolve component")
  )
}

function reloadOnce(): void {
  try {
    if (sessionStorage.getItem(RELOAD_KEY) === '1') return
    sessionStorage.setItem(RELOAD_KEY, '1')
  } catch {
    // Private mode can block sessionStorage; still try a single reload.
  }
  window.location.reload()
}

export function installChunkReloadHandlers(): void {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault()
    reloadOnce()
  })

  window.addEventListener('load', () => {
    try {
      sessionStorage.removeItem(RELOAD_KEY)
    } catch {
      // ignore
    }
  })
}

export function reloadOnChunkError(error: unknown): void {
  if (isChunkLoadError(error)) reloadOnce()
}
