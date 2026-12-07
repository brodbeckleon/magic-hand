// Camera access. Frames stay in memory only (MHR08): nothing here stores or sends pixels.

export interface CameraOptions {
  deviceId?: string;
  width: number;
  height: number;
}

export const DEFAULT_CAMERA: CameraOptions = { width: 640, height: 480 };

export async function openCamera(opts: CameraOptions = DEFAULT_CAMERA): Promise<MediaStream> {
  // e2e only (stripped from production builds): a canvas stream instead of a camera.
  if (import.meta.env.MODE === "e2e") {
    const fake = (window as unknown as { __fakeCamera?: () => MediaStream }).__fakeCamera;
    if (fake) return fake();
  }
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      deviceId: opts.deviceId ? { exact: opts.deviceId } : undefined,
      width: { ideal: opts.width },
      height: { ideal: opts.height },
      frameRate: { ideal: 30 },
    },
  });
}

/** Stops every track so the camera (and its LED) is really off. */
export function closeCamera(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (import.meta.env.MODE === "e2e" && (window as unknown as { __fakeCamera?: unknown }).__fakeCamera) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === "videoinput");
}

export type CameraError = "denied" | "not-found" | "busy" | "unknown";

/** Error names getUserMedia rejects with. */
const CAMERA_ERROR_NAMES = new Set(["NotAllowedError", "SecurityError", "NotFoundError", "OverconstrainedError", "NotReadableError", "AbortError"]);

const nameOf = (err: unknown): string =>
  err && typeof err === "object" && typeof (err as { name?: unknown }).name === "string" ? (err as { name: string }).name : "";

/**
 * Whether opening the camera failed (as opposed to loading the model). By name, not only by class:
 * WebKitGTK rejects with an OverconstrainedError that is no DOMException, which showed "model could
 * not be loaded" on Linux without a camera.
 */
export function isCameraError(err: unknown): boolean {
  return err instanceof DOMException || CAMERA_ERROR_NAMES.has(nameOf(err));
}

export function classifyCameraError(err: unknown): CameraError {
  const name = nameOf(err);
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "not-found";
  if (name === "NotReadableError" || name === "AbortError") return "busy";
  return "unknown";
}
