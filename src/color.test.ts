import { describe, expect, it } from "vitest";
import { hexToOklch, oklchToHex } from "./color";

describe("hexToOklch", () => {
	it("accepts codes with and without a hash", () => {
		expect(hexToOklch("#ff8800")).toEqual(hexToOklch("ff8800"));
	});

	it("is case and whitespace insensitive", () => {
		expect(hexToOklch("  #FF8800 ")).toEqual(hexToOklch("ff8800"));
	});

	it("expands three-digit shorthand", () => {
		expect(hexToOklch("f80")).toEqual(hexToOklch("#ff8800"));
	});

	it.each(["", "#", "ff88", "ff88001", "gg0000", "#12345", "##ff8800"])(
		"rejects %j",
		(text) => {
			expect(hexToOklch(text)).toBeNull();
		},
	);

	it("maps white and black to the lightness extremes", () => {
		expect(hexToOklch("#ffffff")!.l).toBeCloseTo(1, 3);
		expect(hexToOklch("#000000")!.l).toBeCloseTo(0, 3);
	});

	it("round-trips through oklchToHex", () => {
		for (const hex of ["#FF8800", "#123456", "#ABCDEF", "#010203", "#FEFEFE"]) {
			const { l, c, h } = hexToOklch(hex)!;
			expect(oklchToHex(l, c, h)).toBe(hex);
		}
	});
});
