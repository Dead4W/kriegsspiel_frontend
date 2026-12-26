export function capturePointer(target: Element, pointerId: number): boolean {
  try {
    if (!target.isConnected) return false
    target.setPointerCapture(pointerId)
    return true
  } catch {
    // The pointer may already be inactive, or the canvas may have been replaced.
    return false
  }
}

export function releasePointer(target: Element, pointerId: number): void {
  try {
    if (typeof target.hasPointerCapture === "function" && !target.hasPointerCapture(pointerId)) {
      return
    }
    target.releasePointerCapture(pointerId)
  } catch {
    // Capture is already gone after pointerup, cancel, or a lost canvas.
  }
}
