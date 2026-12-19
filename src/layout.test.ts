import { describe, expect, it } from "vitest";
import { fitWheelSize } from "./layout";

const area = { left: 10, top: 10, width: 400, height: 500 };

describe("fitWheelSize", () => {
	it("fills the shorter side when nothing is in the way", () => {
		expect(fitWheelSize(area, [], 4)).toBe(400);
		expect(fitWheelSize({ ...area, width: 600, height: 300 }, [], 4)).toBe(300);
	});

	it("lets controls sit in the corners of the bounding square", () => {
		const corner = { left: 10, top: 440, right: 60, bottom: 500 };
		expect(fitWheelSize(area, [corner], 4)).toBe(400);
	});

	it("shrinks the wheel until it clears a control below it", () => {
		const strip = { left: 150, top: 405, right: 270, bottom: 500 };
		const size = fitWheelSize(area, [strip], 4);
		expect(size).toBeLessThan(400);
		expect(10 + size + 4).toBeLessThanOrEqual(405);
	});

	it("keeps the gap from a corner control that overlaps the circle", () => {
		const corner = { left: 10, top: 380, right: 120, bottom: 500 };
		const size = fitWheelSize(area, [corner], 4);
		const radius = size / 2;
		const centerX = 210;
		const centerY = 10 + radius;
		const dx = Math.max(corner.left - centerX, 0, centerX - corner.right);
		const dy = Math.max(corner.top - centerY, 0, centerY - corner.bottom);
		expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(radius + 4);
		expect(size).toBeLessThan(400);
	});

	it("never returns less than the minimum", () => {
		const everything = { left: 0, top: 0, right: 1000, bottom: 1000 };
		expect(fitWheelSize(area, [everything], 4, 40)).toBe(40);
	});
});

import { idealAspectRatio, type LayoutModel } from "./layout";

describe("idealAspectRatio", () => {
	const bare: LayoutModel = { padding: 0.35, titlebar: 1.75, frame: 0.4, border: 1, controls: [] };
	const swatches = { anchor: "left" as const, inset: 0.45, bottom: 0.45, width: 3.1, height: 4.2 };
	const hex = { anchor: "right" as const, inset: 0.45, bottom: 0.45, width: 6.4, height: 1.6 };

	it("is the width over the wheel square plus chrome when nothing is in the way", () => {
		const ratio = idealAspectRatio(bare);
		const wrapWidth = 364 - 2 * 0.4 * 14 - 2;
		const wheel = Math.floor(wrapWidth - 2 * 0.35 * 14);
		const height = wheel + 2 * 0.35 * 14 + (1.75 + 0.4) * 14 + 2;
		expect(ratio).toBeCloseTo(364 / height, 6);
	});

	it("needs more height when controls intrude on the wheel's square", () => {
		const withControls = idealAspectRatio({ ...bare, controls: [swatches, hex] });
		expect(withControls).toBeLessThan(idealAspectRatio(bare));
	});

	it("lets the wheel stay full width at the returned ratio", () => {
		const model = { ...bare, controls: [swatches, hex] };
		const ratio = idealAspectRatio(model);
		expect(ratio).toBeGreaterThan(0.5);
		expect(ratio).toBeLessThan(1);
	});
});
