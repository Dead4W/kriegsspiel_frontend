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
    vi.stubGlobal("caches", {
      open: async () => memoryCache,
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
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
    await memoryCache.put(
      toAbsoluteAssetUrl(assetUrl),
      new Response("cached-map", {
        status: 200,
        headers: headers({
          "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
          "Content-Type": "image/jpeg",
        }),
      })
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
    await memoryCache.put(
      toAbsoluteAssetUrl(assetUrl),
      new Response("old-map", {
        status: 200,
        headers: headers({
          "Last-Modified": "Tue, 22 Dec 2026 07:08:29 GMT",
        }),
      })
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
})
