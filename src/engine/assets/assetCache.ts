import { toProxyAssetUrl } from "@/engine/assets/proxy.ts"

const MAP_ASSET_CACHE = "kriegspiel-map-assets-v1"
const STORED_HEADER_NAMES = ["content-type", "last-modified", "etag", "content-length"] as const

export type AssetProgress = (percent: number) => void

type InflightAssetLoad = {
  promise: Promise<Blob>
  listeners: Set<AssetProgress>
  lastProgress: number
}

const inflightAssetLoads = new Map<string, InflightAssetLoad>()

export function toAbsoluteAssetUrl(url: string): string {
  try {
    return new URL(url, window.location.href).toString()
  } catch {
    return url
  }
}

export async function fetchCachedBlobWithFallback(
  url: string,
  onProgress?: AssetProgress
): Promise<Blob> {
  const cacheKey = toAbsoluteAssetUrl(url)
  const inflight = inflightAssetLoads.get(cacheKey)
  if (inflight) {
    if (onProgress) {
      inflight.listeners.add(onProgress)
      if (inflight.lastProgress > 0) onProgress(inflight.lastProgress)
    }
    try {
      return await inflight.promise
    } finally {
      if (onProgress) inflight.listeners.delete(onProgress)
    }
  }

  const listeners = new Set<AssetProgress>()
  if (onProgress) listeners.add(onProgress)

  const load: InflightAssetLoad = {
    promise: Promise.resolve(null as unknown as Blob),
    listeners,
    lastProgress: 0,
  }
  load.promise = loadCachedBlobWithFallback(url, cacheKey, (percent) => {
    load.lastProgress = percent
    for (const listener of load.listeners) listener(percent)
  }).finally(() => {
    inflightAssetLoads.delete(cacheKey)
  })
  inflightAssetLoads.set(cacheKey, load)

  return await load.promise
}

async function loadCachedBlobWithFallback(
  url: string,
  cacheKey: string,
  onProgress?: AssetProgress
): Promise<Blob> {
  try {
    return await fetchCachedBlob(url, cacheKey, onProgress)
  } catch {
    const proxyUrl = toProxyAssetUrl(url)
    if (!proxyUrl) throw new Error("asset_load_failed")
    try {
      return await fetchCachedBlob(proxyUrl, cacheKey, onProgress)
    } catch (proxyError) {
      const stale = await readCachedBlob(cacheKey)
      if (stale) {
        onProgress?.(100)
        return stale
      }
      throw proxyError
    }
  }
}

export async function fetchCachedBlob(
  fetchUrl: string,
  cacheKey: string,
  onProgress?: AssetProgress
): Promise<Blob> {
  const cache = await openMapAssetCache()
  const cached = cache ? await matchCachedResponse(cache, cacheKey) : undefined

  if (cached) {
    const probe = await probeAssetHeaders(fetchUrl)
    if (probe && validatorsMatch(cached.headers, probe)) {
      onProgress?.(100)
      return await cached.blob()
    }
  }

  const downloaded = await downloadBlob(fetchUrl, onProgress)
  if (cache) {
    await writeCachedBlob(cache, cacheKey, downloaded.blob, downloaded.headers)
  }
  return downloaded.blob
}

async function openMapAssetCache(): Promise<Cache | null> {
  if (typeof caches === "undefined") return null
  try {
    return await caches.open(MAP_ASSET_CACHE)
  } catch {
    return null
  }
}

async function matchCachedResponse(cache: Cache, cacheKey: string): Promise<Response | undefined> {
  try {
    return await cache.match(cacheKey)
  } catch {
    return undefined
  }
}

async function readCachedBlob(cacheKey: string): Promise<Blob | null> {
  const cache = await openMapAssetCache()
  if (!cache) return null
  const cached = await matchCachedResponse(cache, cacheKey)
  if (!cached) return null
  try {
    return await cached.blob()
  } catch {
    return null
  }
}

async function writeCachedBlob(
  cache: Cache,
  cacheKey: string,
  blob: Blob,
  sourceHeaders: Headers
): Promise<void> {
  const headers = new Headers()
  for (const name of STORED_HEADER_NAMES) {
    const value = sourceHeaders.get(name)
    if (value) headers.set(name, value)
  }
  if (!headers.has("content-type") && blob.type) {
    headers.set("content-type", blob.type)
  }
  if (!headers.has("content-length")) {
    headers.set("content-length", String(blob.size))
  }

  try {
    await cache.put(
      cacheKey,
      new Response(blob, {
        status: 200,
        headers,
      })
    )
  } catch {
    // Quota or private-mode failures should not block map loading.
  }
}

async function probeAssetHeaders(fetchUrl: string): Promise<Headers | null> {
  try {
    const response = await fetch(fetchUrl, {
      method: "HEAD",
      cache: "no-store",
    })
    if (!response.ok) return null
    return response.headers
  } catch {
    return null
  }
}

function validatorsMatch(cached: Headers, probe: Headers): boolean {
  const cachedModified = cached.get("last-modified")
  const probeModified = probe.get("last-modified")
  if (cachedModified && probeModified) {
    const cachedTime = Date.parse(cachedModified)
    const probeTime = Date.parse(probeModified)
    if (Number.isFinite(cachedTime) && Number.isFinite(probeTime)) {
      return cachedTime === probeTime
    }
    return cachedModified === probeModified
  }

  const cachedEtag = cached.get("etag")
  const probeEtag = probe.get("etag")
  return Boolean(cachedEtag && probeEtag && cachedEtag === probeEtag)
}

async function downloadBlob(
  fetchUrl: string,
  onProgress?: AssetProgress
): Promise<{ blob: Blob; headers: Headers }> {
  let response: Response
  try {
    response = await fetch(fetchUrl, { cache: "reload" })
  } catch {
    throw new Error("asset_load_failed")
  }
  if (!response.ok) throw new Error("asset_load_failed")

  const total = Number(response.headers.get("content-length"))
  if (!total || !response.body) {
    const blob = await response.blob()
    onProgress?.(100)
    return { blob, headers: response.headers }
  }

  const reader = response.body.getReader()
  let loaded = 0
  const chunks: Uint8Array[] = []

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    loaded += value.length
    chunks.push(value)
    onProgress?.(Math.round((loaded / total) * 100))
  }

  const blob = new Blob(chunks as BlobPart[], {
    type: response.headers.get("content-type") ?? undefined,
  })
  return { blob, headers: response.headers }
}
