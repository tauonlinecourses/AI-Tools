import { describe, expect, it } from "vitest";
import {
  canvasBounds,
  coverScale,
  fitBoxWidth,
  outputSize,
  rotatedBounds,
  unionRect,
} from "./geometry";
import { downloadFileName } from "./render";
import circle from "./generated/mask-circle.json";
import circles3 from "./generated/mask-circles3.json";
import overlays from "./generated/overlays.json";

describe("geometry", () => {
  it("covers the box with the image's short side", () => {
    expect(coverScale(2000, 1000, 500, 500)).toBe(0.5); // height decides
    expect(coverScale(1000, 2000, 500, 500)).toBe(0.5); // width decides
    expect(coverScale(400, 300, 800, 300)).toBe(2);
  });

  it("leaves an unrotated rect unchanged", () => {
    const r = { x: 0.1, y: 0.2, width: 0.5, height: 0.4 };
    const b = rotatedBounds(r, 0, 1);
    expect(b.x).toBeCloseTo(0.1);
    expect(b.y).toBeCloseTo(0.2);
    expect(b.width).toBeCloseTo(0.5);
    expect(b.height).toBeCloseTo(0.4);
  });

  it("swaps width and height at 90 degrees in real pixels", () => {
    // Box twice as tall as wide: a 1 x 0.25 rect is 1 x 0.5 width units.
    const b = rotatedBounds({ x: 0, y: 0, width: 1, height: 0.25 }, 90, 2);
    expect(b.width).toBeCloseTo(0.5);
    expect(b.height).toBeCloseTo(0.5); // 1 width unit = 0.5 of the box height
    expect(b.x + b.width / 2).toBeCloseTo(0.5); // centre stays put
    expect(b.y + b.height / 2).toBeCloseTo(0.125);
  });

  it("grows the canvas to include overlays that stick out", () => {
    const bounds = canvasBounds([{ x: -0.1, y: 0, width: 1.2, height: 1, rotation: 0 }], 1);
    expect(bounds.x).toBeCloseTo(-0.1);
    expect(bounds.y).toBeCloseTo(0);
    expect(bounds.width).toBeCloseTo(1.2);
    expect(bounds.height).toBeCloseTo(1);
    expect(canvasBounds([], 1)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(unionRect({ x: 0, y: 0, width: 1, height: 1 }, { x: 0.5, y: 0.5, width: 1, height: 1 }))
      .toEqual({ x: 0, y: 0, width: 1.5, height: 1.5 });
  });

  it("sizes output and fits it into an area", () => {
    const bounds = { x: 0, y: 0, width: 1, height: 1 };
    expect(outputSize(bounds, 1000, 0.5)).toEqual({ width: 1000, height: 500 });
    expect(fitBoxWidth(bounds, 0.5, 800, 300)).toBe(600); // height-limited
    expect(fitBoxWidth(bounds, 0.5, 400, 300)).toBe(400); // width-limited
  });

  it("names downloads after the source file and style", () => {
    expect(downloadFileName("רונית.photo.JPG", "circle")).toBe("רונית.photo-circle.png");
    expect(downloadFileName(".png", "circles3")).toBe("image-circles3.png");
    expect(downloadFileName("photo.png", "circle", "jpeg")).toBe("photo-circle.jpg");
  });
});

describe("extracted styles", () => {
  it.each([
    ["circle", circle],
    ["circles3", circles3],
  ])("%s mask is a closed SVG path inside its box", (_id, mask) => {
    expect(mask.width).toBe(10000);
    expect(mask.height).toBeGreaterThan(0);
    expect(mask.d).toMatch(/^M/);
    expect(mask.d).toMatch(/^[MLCQZ0-9 -]+$/);
    expect(mask.d.endsWith("Z")).toBe(true);
    const nums = mask.d.match(/-?\d+/g)!.map(Number);
    const xs = nums.filter((_, i) => i % 2 === 0);
    // Coordinates come in x y pairs only within commands; check the overall range loosely.
    expect(Math.min(...nums)).toBeGreaterThanOrEqual(-50);
    expect(Math.max(...xs)).toBeLessThanOrEqual(Math.max(mask.width, mask.height) + 50);
  });

  it("keeps the circle masks' shapes (aspect from the deck layouts)", () => {
    expect(circle.height / circle.width).toBeCloseTo(4194142 / 4179101, 3);
    expect(circles3.height / circles3.width).toBeCloseTo(3326859 / 9781870, 3);
  });

  it("places the laurel around the circle, slightly rotated", () => {
    const laurel = overlays.laurel;
    expect(laurel.mask).toBe("circle");
    expect(laurel.x).toBeLessThan(0); // leaves reach left of the circle
    expect(laurel.width).toBeGreaterThan(1);
    expect(laurel.rotation).toBeCloseTo(4.36, 1);
  });
});
