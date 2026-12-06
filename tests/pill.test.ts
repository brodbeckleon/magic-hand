import { pillSize } from "../src/app/screens/Pill.tsx";

describe("pillSize", () => {
  it("slim bar without camera, wider with the small thumbnail (room for the slide buttons, pause, hide, open and quit)", () => {
    expect(pillSize("off")).toEqual({ width: 454, height: 64 });
    expect(pillSize("small")).toEqual({ width: 538, height: 64 });
  });

  it("the slide buttons and the state symbol cost no room of the status text: 90 px wider than before them", () => {
    expect(pillSize("off").width - 364).toBe(90);
    expect(pillSize("small").width - 448).toBe(90);
  });

  it("large camera keeps the camera's aspect ratio above the bar", () => {
    expect(pillSize("large", 4 / 3)).toEqual({ width: 450, height: 326 + 16 + 64 });
    expect(pillSize("large", 16 / 9)).toEqual({ width: 450, height: 244 + 16 + 64 });
  });
});
