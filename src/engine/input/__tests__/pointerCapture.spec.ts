import { describe, expect, it, vi } from "vitest"
import { capturePointer, releasePointer } from "@/engine/input/pointerCapture"

function fakeTarget(overrides: Partial<Element> = {}): Element {
  return {
    isConnected: true,
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    ...overrides,
  } as unknown as Element
}

describe("pointerCapture", () => {
  it("captures an active pointer on a connected element", () => {
    const target = fakeTarget()
    expect(capturePointer(target, 7)).toBe(true)
    expect(target.setPointerCapture).toHaveBeenCalledWith(7)
  })

  it("ignores InvalidStateError from setPointerCapture", () => {
    const target = fakeTarget({
      setPointerCapture: vi.fn(() => {
        throw new DOMException("Failed to execute 'setPointerCapture' on 'Element'", "InvalidStateError")
      }),
    })

    expect(capturePointer(target, 7)).toBe(false)
  })

  it("does not capture when the element is detached", () => {
    const target = fakeTarget({ isConnected: false })
    expect(capturePointer(target, 7)).toBe(false)
    expect(target.setPointerCapture).not.toHaveBeenCalled()
  })

  it("releases capture only when the element still holds the pointer", () => {
    const target = fakeTarget({
      hasPointerCapture: vi.fn(() => false),
    })

    releasePointer(target, 7)
    expect(target.releasePointerCapture).not.toHaveBeenCalled()
  })
})
