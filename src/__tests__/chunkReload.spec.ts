import { afterEach, describe, expect, it, vi } from "vitest"
import { isChunkLoadError, reloadOnChunkError } from "@/chunkReload"

describe("chunkReload", () => {
  afterEach(() => {
    sessionStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("treats a failed lazy route component as a chunk load error", () => {
    expect(
      isChunkLoadError(new Error('Couldn\'t resolve component "default" at "/:locale(ru|en)"'))
    ).toBe(true)
  })

  it("reloads once when a lazy view chunk cannot be resolved", () => {
    const reload = vi.fn()
    vi.stubGlobal("location", { reload })

    reloadOnChunkError(new Error('Couldn\'t resolve component "default" at "/:locale(ru|en)"'))
    reloadOnChunkError(new Error('Couldn\'t resolve component "default" at "/:locale(ru|en)"'))

    expect(reload).toHaveBeenCalledTimes(1)
  })
})
