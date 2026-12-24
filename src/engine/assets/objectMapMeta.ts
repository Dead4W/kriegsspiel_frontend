import { fetchCachedBlobWithFallback, toAbsoluteAssetUrl } from "@/engine/assets/assetCache.ts"

export type ObjectMapMeta = Record<string, unknown>

export async function loadObjectMapMeta(url: string): Promise<ObjectMapMeta> {
  const blob = await fetchCachedBlobWithFallback(toAbsoluteAssetUrl(url))
  const text = await blob.text()
  return await parseSlimObjectMapMeta(text)
}

export function slimObjectMapMeta(parsed: Record<string, unknown> | null): ObjectMapMeta {
  const entityToColorRaw =
    parsed && typeof parsed === "object"
      ? (parsed.entity_to_color as Record<string, unknown>)
      : null
  const entityToColor: Record<string, [number, number, number]> = {}
  if (entityToColorRaw && typeof entityToColorRaw === "object") {
    for (const key of Object.keys(entityToColorRaw)) {
      const color = entityToColorRaw[key]
      if (!Array.isArray(color) || color.length < 3) continue
      const r = Number(color[0])
      const g = Number(color[1])
      const b = Number(color[2])
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue
      entityToColor[key] = [
        Math.max(0, Math.min(255, Math.round(r))),
        Math.max(0, Math.min(255, Math.round(g))),
        Math.max(0, Math.min(255, Math.round(b))),
      ]
    }
  }

  return {
    entity_to_color: entityToColor,
    time: parsed?.time ?? parsed?.sunTime ?? parsed?.timeHours,
  }
}

async function parseSlimObjectMapMeta(text: string): Promise<ObjectMapMeta> {
  if (typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    return slimObjectMapMeta(JSON.parse(text) as Record<string, unknown>)
  }

  const workerSource = `
self.onmessage = (event) => {
  try {
    const parsed = JSON.parse(event.data)
    const entityToColorRaw =
      parsed && typeof parsed === 'object' ? parsed.entity_to_color : null
    const entityToColor = {}
    if (entityToColorRaw && typeof entityToColorRaw === 'object') {
      const keys = Object.keys(entityToColorRaw)
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i]
        const color = entityToColorRaw[key]
        if (!Array.isArray(color) || color.length < 3) continue
        const r = Number(color[0])
        const g = Number(color[1])
        const b = Number(color[2])
        if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue
        entityToColor[key] = [
          Math.max(0, Math.min(255, Math.round(r))),
          Math.max(0, Math.min(255, Math.round(g))),
          Math.max(0, Math.min(255, Math.round(b))),
        ]
      }
    }
    self.postMessage({
      ok: true,
      data: {
        entity_to_color: entityToColor,
        time: parsed?.time ?? parsed?.sunTime ?? parsed?.timeHours,
      },
    })
  } catch (error) {
    self.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : 'json_parse_failed',
    })
  }
}
`

  const blobUrl = URL.createObjectURL(new Blob([workerSource], { type: "application/javascript" }))

  try {
    return await new Promise<ObjectMapMeta>((resolve, reject) => {
      const worker = new Worker(blobUrl)
      worker.onmessage = (event: MessageEvent<{ ok: boolean; data?: ObjectMapMeta; error?: string }>) => {
        worker.terminate()
        if (event.data?.ok) {
          resolve(event.data.data as ObjectMapMeta)
          return
        }
        reject(new Error(event.data?.error || "json_parse_failed"))
      }
      worker.onerror = () => {
        worker.terminate()
        reject(new Error("json_parse_failed"))
      }
      worker.postMessage(text)
    })
  } catch {
    return slimObjectMapMeta(JSON.parse(text) as Record<string, unknown>)
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}
