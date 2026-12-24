import { fetchCachedBlobWithFallback } from "@/engine/assets/assetCache.ts"

export async function loadImageWithProgress(
  url: string,
  onProgress?: (percent: number) => void
): Promise<ImageBitmap> {
  try {
    const blob = await fetchCachedBlobWithFallback(url, onProgress)
    return await createImageBitmap(blob)
  } catch {
    throw new Error("map_load_failed")
  }
}
