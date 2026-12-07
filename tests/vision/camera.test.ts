import { classifyCameraError, isCameraError } from "../../src/vision/camera.ts";

describe("classifyCameraError", () => {
  it.each([
    ["NotAllowedError", "denied"],
    ["SecurityError", "denied"],
    ["NotFoundError", "not-found"],
    ["OverconstrainedError", "not-found"],
    ["NotReadableError", "busy"],
    ["AbortError", "busy"],
    ["SomethingElse", "unknown"],
  ])("%s -> %s", (name, expected) => {
    expect(classifyCameraError(new DOMException("x", name))).toBe(expected);
  });

  it("treats non-DOM errors as unknown", () => {
    expect(classifyCameraError(new Error("boom"))).toBe("unknown");
  });
});

describe("isCameraError", () => {
  /** WebKitGTK's OverconstrainedError is not a DOMException. */
  class OverconstrainedError extends Error {
    constructor() {
      super("Invalid constraint");
      this.name = "OverconstrainedError";
    }
  }

  it("recognises camera errors by name, also when they are no DOMException", () => {
    expect(isCameraError(new DOMException("x", "NotAllowedError"))).toBe(true);
    expect(isCameraError(new OverconstrainedError())).toBe(true);
    expect(classifyCameraError(new OverconstrainedError())).toBe("not-found");
  });

  it("leaves other failures (the model, the GPU) alone", () => {
    expect(isCameraError(new Error("no-gpu: software renderer"))).toBe(false);
    expect(isCameraError(new TypeError("failed to fetch"))).toBe(false);
    expect(isCameraError("boom")).toBe(false);
  });
});
