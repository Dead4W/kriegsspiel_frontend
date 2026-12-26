import { toProxyAssetUrl } from "@/engine/assets/proxy.ts"

const MAP_ASSET_CACHE = "kriegspiel-map-assets-v1"
const MAP_ASSET_META_PREFIX = "kriegspiel-map-asset-meta:"
const MAP_ASSET_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const MAP_ASSET_DEFAULT_FRESH_MS = 15 * 60 * 1000
const CACHED_AT_HEADER = "x-kriegspiel-cached-at"
const STORED_HEADER_NAMES = [
  "content-type",
  "last-modified",
  "etag",
  "content-length",
  "cache-control",
] as const

type AssetCacheMeta = {
  lastModified?: string
  etag?: string
  cacheControl?: string
  cachedAt: number
  validatedAt: number
}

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
    const meta = readAssetCacheMeta(cacheKey) ?? metaFromHeaders(cached.headers)
    const cachedAt = readCachedAt(cacheKey, cached.headers, meta)
    if (isAssetCacheExpired(cachedAt)) {
      if (cache) await deleteCachedAsset(cache, cacheKey)
    } else {
      if (isAssetCacheFresh(meta)) {
        onProgress?.(100)
        return await cached.blob()
      }

      const probe = await probeAssetHeaders(fetchUrl)
      if (probe && validatorsMatch(cached.headers, probe)) {
        writeAssetCacheMeta(cacheKey, probe, {
          cachedAt: cachedAt ?? Date.now(),
          validatedAt: Date.now(),
        })
        onProgress?.(100)
        return await cached.blob()
      }
    }
  }

  const downloaded = await downloadBlob(fetchUrl, onProgress)
  const cachedAt = Date.now()
  if (cache) {
    await writeCachedBlob(cache, cacheKey, downloaded.blob, downloaded.headers, cachedAt)
  }
  writeAssetCacheMeta(cacheKey, downloaded.headers, {
    cachedAt,
    validatedAt: cachedAt,
  })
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
  const meta = readAssetCacheMeta(cacheKey) ?? metaFromHeaders(cached.headers)
  if (isAssetCacheExpired(readCachedAt(cacheKey, cached.headers, meta))) {
    await deleteCachedAsset(cache, cacheKey)
    return null
  }
  try {
    return await cached.blob()
  } catch {
    return null
  }
}

async function deleteCachedAsset(cache: Cache, cacheKey: string): Promise<void> {
  try {
    await cache.delete(cacheKey)
  } catch {
    // Ignore cache delete failures; the next load can overwrite the entry.
  }
  try {
    localStorage.removeItem(MAP_ASSET_META_PREFIX + cacheKey)
  } catch {
    // Ignore quota / private-mode failures.
  }
}

async function writeCachedBlob(
  cache: Cache,
  cacheKey: string,
  blob: Blob,
  sourceHeaders: Headers,
  cachedAt: number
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
  headers.set(CACHED_AT_HEADER, String(cachedAt))

  try {
    await cache.put(
      cacheKey,
      new Response(await blob.arrayBuffer(), {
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

function metaFromHeaders(headers: Headers): AssetCacheMeta | null {
  const cacheControl = headers.get("cache-control") ?? undefined
  if (!cacheControl) return null
  return {
    lastModified: headers.get("last-modified") ?? undefined,
    etag: headers.get("etag") ?? undefined,
    cacheControl,
    cachedAt: 0,
    validatedAt: 0,
  }
}

function parseMaxAgeSeconds(cacheControl: string | undefined): number | null {
  if (!cacheControl) return null
  if (/(?:^|,)\s*(?:no-store|no-cache)\b/i.test(cacheControl)) return null
  const match = cacheControl.match(/(?:^|,)\s*max-age=(\d+)/i)
  if (!match) return null
  const maxAge = Number(match[1])
  return Number.isFinite(maxAge) ? maxAge : null
}

function isAssetCacheFresh(meta: AssetCacheMeta | null): boolean {
  if (!meta?.validatedAt) return false
  if (meta.cacheControl && /(?:^|,)\s*(?:no-store|no-cache)\b/i.test(meta.cacheControl)) {
    return false
  }
  const maxAgeSeconds = parseMaxAgeSeconds(meta.cacheControl)
  if (maxAgeSeconds != null && maxAgeSeconds > 0) {
    return Date.now() - meta.validatedAt < maxAgeSeconds * 1000
  }
  return Date.now() - meta.validatedAt < MAP_ASSET_DEFAULT_FRESH_MS
}

function readCachedAt(
  cacheKey: string,
  headers: Headers,
  meta: AssetCacheMeta | null
): number | null {
  if (meta && Number.isFinite(meta.cachedAt) && meta.cachedAt > 0) return meta.cachedAt
  const headerValue = Number(headers.get(CACHED_AT_HEADER))
  if (Number.isFinite(headerValue) && headerValue > 0) return headerValue
  const stored = readAssetCacheMeta(cacheKey)
  return stored?.cachedAt ?? null
}

function isAssetCacheExpired(cachedAt: number | null): boolean {
  if (cachedAt == null) return true
  return Date.now() - cachedAt >= MAP_ASSET_CACHE_TTL_MS
}

function readAssetCacheMeta(cacheKey: string): AssetCacheMeta | null {
  try {
    const raw = localStorage.getItem(MAP_ASSET_META_PREFIX + cacheKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as AssetCacheMeta
    if (!parsed || typeof parsed !== "object") return null
    if (!Number.isFinite(parsed.validatedAt) || !Number.isFinite(parsed.cachedAt)) return null
    return parsed
  } catch {
    return null
  }
}

function writeAssetCacheMeta(
  cacheKey: string,
  headers: Headers,
  times: { cachedAt: number; validatedAt: number }
): void {
  const meta: AssetCacheMeta = {
    lastModified: headers.get("last-modified") ?? undefined,
    etag: headers.get("etag") ?? undefined,
    cacheControl: headers.get("cache-control") ?? undefined,
    cachedAt: times.cachedAt,
    validatedAt: times.validatedAt,
  }
  try {
    localStorage.setItem(MAP_ASSET_META_PREFIX + cacheKey, JSON.stringify(meta))
  } catch {
    // Ignore quota / private-mode failures.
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
