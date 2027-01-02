import { percentile } from "./stats";

const hundred = Array.from({ length: 100 }, (_, i) => i + 1);

test("nearest-rank percentiles", () => {
  expect(percentile(hundred, 50)).toBe(50);
  expect(percentile(hundred, 95)).toBe(95);
  expect(percentile(hundred, 99)).toBe(99);
  expect(percentile(hundred, 100)).toBe(100);
});

test("works on tiny inputs", () => {
  expect(percentile([7], 95)).toBe(7);
  expect(percentile([1, 2], 50)).toBe(1);
  expect(percentile([1, 2], 51)).toBe(2);
});

test("an empty input has no percentile", () => {
  expect(percentile([], 95)).toBeNaN();
});