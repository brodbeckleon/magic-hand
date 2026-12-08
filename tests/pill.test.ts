import { pillSize } from "../src/app/screens/Pill.tsx";

describe("pillSize", () => {
  it("slim bar without camera, wider with the small thumbnail (room for pause, hide, open and quit)", () => {
    expect(pillSize("off")).toEqual({ width: 374, height: 64 });
    expect(pillSize("small")).toEqual({ width: 458, height: 64 });
  });

  it("no slide buttons: 80 px narrower than with them (2 × 34 px, 2 px between, 10 px gap)", () => {
    expect(454 - pillSize("off").width).toBe(80);
    expect(538 - pillSize("small").width).toBe(80);
  });

  it("large camera keeps the camera's aspect ratio above the bar", () => {
    expect(pillSize("large", 4 / 3)).toEqual({ width: 450, height: 326 + 16 + 64 });
    expect(pillSize("large", 16 / 9)).toEqual({ width: 450, height: 244 + 16 + 64 });
  });
});
