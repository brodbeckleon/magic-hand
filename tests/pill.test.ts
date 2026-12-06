import { pillSize } from "../src/app/screens/Pill.tsx";

describe("pillSize", () => {
  it("slim bar without camera, wider with the small thumbnail (room for the slide buttons, pause, hide, open and quit)", () => {
    expect(pillSize("off")).toEqual({ width: 444, height: 64 });
    expect(pillSize("small")).toEqual({ width: 528, height: 64 });
  });

  it("the slide buttons cost no room of the status text: 80 px wider than before them", () => {
    expect(pillSize("off").width - 364).toBe(80);
    expect(pillSize("small").width - 448).toBe(80);
  });

  it("large camera keeps the camera's aspect ratio above the bar", () => {
    expect(pillSize("large", 4 / 3)).toEqual({ width: 440, height: 318 + 16 + 64 });
    expect(pillSize("large", 16 / 9)).toEqual({ width: 440, height: 239 + 16 + 64 });
  });
});
