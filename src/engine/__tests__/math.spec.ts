import { describe, expect, it } from "vitest";
import { reactive, isProxy } from "vue";
import { cloneVec2 } from "@/engine/math";

describe("cloneVec2", () => {
  it("returns a plain point from a Vue proxy", () => {
    const point = reactive({ x: 3, y: 4 });
    const cloned = cloneVec2(point);

    expect(isProxy(cloned)).toBe(false);
    expect(cloned).toEqual({ x: 3, y: 4 });
    expect(cloned).not.toBe(point);
  });
});
