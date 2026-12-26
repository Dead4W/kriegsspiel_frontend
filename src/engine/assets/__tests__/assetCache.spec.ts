import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fetchCachedBlobWithFallback, toAbsoluteAssetUrl } from "@/engine/assets/assetCache"

class MemoryCache {
  private readonly store = new Map<string, Response>()

  async match(request: RequestInfo): Promise<Response | undefined> {
    const key = typeof request === "string" ? request : request.url
    const cached = this.store.get(key)
    return cached ? cached.clone() : undefined
  }

  async put(request: RequestInfo, response: Response): Promise<void> {
    const key = typeof request === "string" ? request : request.url
    this.store.set(key, response)
  }

  async delete(request: RequestInfo): Promise<boolean> {
    const key = typeof request === "string" ? request : request.url
    return this.store.delete(key)
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const STALE_MS = 16 * 60 * 1000

function seedCachedAsset(
  memoryCache: MemoryCache,
  assetUrl: string,
  body: string,
  headerValues: Record<string, string>,
  cachedAt = Date.now(),
  validatedAt = cachedAt
): Promise<void> {
  const cacheKey = toAbsoluteAssetUrl(assetUrl)
  localStorage.setItem(
    `kriegspiel-map-asset-meta:${cacheKey}`,
    JSON.stringify({
      lastModified: headerValues["Last-Modified"],
      etag: headerValues.ETag,
      cacheControl: headerValues["Cache-Control"],
      cachedAt,
      validatedAt,
    })
  )
  return memoryCache.put(
    cacheKey,
    new Response(body, {
      status: 200,
      headers: headers({
        ...headerValues,
        "x-kriegspiel-cached-at": String(cachedAt),
      }),
    })
  )
}

function headers(values: Record<string, string>): Headers {
  return new Headers(values)
}

describe("fetchCachedBlobWithFallback", () => {
  const assetUrl = "https://cdn.example/map.jpeg"
  let memoryCache: MemoryCache
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    memoryCache = new MemoryCache()
    fetchMock = vi.fn()
    localStorage.clear()
    vi.stubGlobal("caches", {
      open: async () => memoryCache,
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("downloads the asset on the first request and stores validators", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: headers({
            "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
            "Content-Length": "4",
          }),
        })
      }
      return new Response("map!", {
        status: 200,
        headers: headers({
          "Content-Type": "image/jpeg",
          "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
          "Content-Length": "4",
        }),
      })
    })

    const blob = await fetchCachedBlobWithFallback(assetUrl)
    expect(await blob.text()).toBe("map!")
    expect(fetchMock.mock.calls.some((call) => call[1]?.method !== "HEAD")).toBe(true)

    const cached = await memoryCache.match(toAbsoluteAssetUrl(assetUrl))
    expect(cached?.headers.get("Last-Modified")).toBe("Tue, 22 Dec 2026 07:08:29 GMT")
  })

  it("reuses the cached blob when HEAD Last-Modified is unchanged", async () => {
    await seedCachedAsset(
      memoryCache,
      assetUrl,
      "cached-map",
      {
        "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
        "Content-Type": "image/jpeg",
      },
      Date.now(),
      Date.now() - STALE_MS
    )

    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: headers({
            "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
          }),
        })
      }
      throw new Error("GET should not run for an unchanged asset")
    })

    const progress: number[] = []
    const blob = await fetchCachedBlobWithFallback(assetUrl, (percent) => progress.push(percent))

    expect(await blob.text()).toBe("cached-map")
    expect(progress).toEqual([100])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "HEAD", cache: "no-store" })
  })

  it("downloads a new blob when HEAD Last-Modified changes", async () => {
    await seedCachedAsset(
      memoryCache,
      assetUrl,
      "old-map",
      {
        "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
      },
      Date.now(),
      Date.now() - STALE_MS
    )

    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: headers({
            "Last-Modified": "Wed, 23 Dec 2026 07:08:29 GMT",
          }),
        })
      }
      return new Response("new-map", {
        status: 200,
        headers: headers({
          "Last-Modified": "Wed, 23 Dec 2026 07:08:29 GMT",
          "Content-Length": "7",
        }),
      })
    })

    const blob = await fetchCachedBlobWithFallback(assetUrl)
    expect(await blob.text()).toBe("new-map")

    const cached = await memoryCache.match(toAbsoluteAssetUrl(assetUrl))
    expect(cached?.headers.get("Last-Modified")).toBe("Wed, 23 Dec 2026 07:08:29 GMT")
    expect(fetchMock.mock.calls.some((call) => call[1]?.cache === "reload")).toBe(true)
  })

  it("falls back to the proxy and keeps the original URL as the cache key", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith("https://cdn.example/")) {
        throw new TypeError("Failed to fetch")
      }
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: headers({
            "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
          }),
        })
      }
      return new Response("proxied-map", {
        status: 200,
        headers: headers({
          "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
          "Content-Length": "11",
        }),
      })
    })

    const blob = await fetchCachedBlobWithFallback(assetUrl)
    expect(await blob.text()).toBe("proxied-map")

    const cached = await memoryCache.match(toAbsoluteAssetUrl(assetUrl))
    expect(cached?.headers.get("Last-Modified")).toBe("Tue, 22 Dec 2026 07:08:29 GMT")
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/proxy/image?url="))).toBe(true)
  })

  it("shares one download between parallel callers of the same URL", async () => {
    let releaseGet: (() => void) | undefined
    const getGate = new Promise<void>((resolve) => {
      releaseGet = resolve
    })

    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "HEAD") {
        return new Response(null, { status: 200 })
      }
      await getGate
      return new Response("shared-map", {
        status: 200,
        headers: headers({
          "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
          "Content-Length": "10",
        }),
      })
    })

    const firstProgress: number[] = []
    const secondProgress: number[] = []
    const first = fetchCachedBlobWithFallback(assetUrl, (percent) => firstProgress.push(percent))
    const second = fetchCachedBlobWithFallback(assetUrl, (percent) => secondProgress.push(percent))
    releaseGet?.()

    const [firstBlob, secondBlob] = await Promise.all([first, second])
    expect(await firstBlob.text()).toBe("shared-map")
    expect(await secondBlob.text()).toBe("shared-map")
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method !== "HEAD")).toHaveLength(1)
    expect(firstProgress.at(-1)).toBe(100)
    expect(secondProgress.at(-1)).toBe(100)
  })

  it("skips HEAD while a cached asset without max-age is still recently validated", async () => {
    await seedCachedAsset(memoryCache, assetUrl, "fresh-map", {
      "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
      "Cache-Control": "private, must-revalidate",
      "Content-Type": "image/jpeg",
    })

    fetchMock.mockImplementation(async () => {
      throw new Error("network should not run for a recently validated cached asset")
    })

    const blob = await fetchCachedBlobWithFallback(assetUrl)
    expect(await blob.text()).toBe("fresh-map")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("skips HEAD while the cached asset is still within max-age", async () => {
    await seedCachedAsset(memoryCache, assetUrl, "fresh-map", {
      "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
      "Cache-Control": "max-age=600",
      "Content-Type": "image/jpeg",
    })

    fetchMock.mockImplementation(async () => {
      throw new Error("network should not run for a fresh cached asset")
    })

    const blob = await fetchCachedBlobWithFallback(assetUrl)
    expect(await blob.text()).toBe("fresh-map")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("re-downloads the asset after the cache entry is older than one day", async () => {
    await seedCachedAsset(
      memoryCache,
      assetUrl,
      "expired-map",
      {
        "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
        "Content-Type": "image/jpeg",
      },
      Date.now() - DAY_MS - 1
    )

    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "HEAD") {
        throw new Error("HEAD should not run for an expired cache entry")
      }
      return new Response("fresh-map", {
        status: 200,
        headers: headers({
          "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
          "Content-Length": "9",
        }),
      })
    })

    const blob = await fetchCachedBlobWithFallback(assetUrl)
    expect(await blob.text()).toBe("fresh-map")
    expect(fetchMock.mock.calls.some((call) => call[1]?.cache === "reload")).toBe(true)

    const cached = await memoryCache.match(toAbsoluteAssetUrl(assetUrl))
    expect(await (await cached?.blob())?.text()).toBe("fresh-map")
  })

  it("does not reuse an expired cache entry when the network is unavailable", async () => {
    await seedCachedAsset(
      memoryCache,
      assetUrl,
      "expired-map",
      {
        "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
      },
      Date.now() - DAY_MS - 1
    )

    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch")
    })

    await expect(fetchCachedBlobWithFallback(assetUrl)).rejects.toThrow("asset_load_failed")
    expect(await memoryCache.match(toAbsoluteAssetUrl(assetUrl))).toBeUndefined()
  })
})
