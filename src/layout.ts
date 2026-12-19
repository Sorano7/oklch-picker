export interface Rect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface WheelArea {
	left: number;
	top: number;
	width: number;
	height: number;
}

function distanceToRect(x: number, y: number, rect: Rect): number {
	const dx = Math.max(rect.left - x, 0, x - rect.right);
	const dy = Math.max(rect.top - y, 0, y - rect.bottom);
	return Math.hypot(dx, dy);
}

/** Largest wheel diameter that fits the area, top-aligned and centered, without touching any obstacle. */
export function fitWheelSize(area: WheelArea, obstacles: Rect[], gap: number, minimum = 40): number {
	const centerX = area.left + area.width / 2;
	for (let size = Math.floor(Math.min(area.width, area.height)); size > minimum; size--) {
		const centerY = area.top + size / 2;
		const clear = obstacles.every(
			(rect) => distanceToRect(centerX, centerY, rect) >= size / 2 + gap,
		);
		if (clear) return size;
	}
	return minimum;
}

export const WHEEL_GAP = 4;

const REFERENCE_REM_PX = 14;

export interface ControlBox {
	anchor: "left" | "right";
	inset: number;
	bottom: number;
	width: number;
	height: number;
}

/** Layout measurements in rem, except border (the picker area's own border) in device-independent px. */
export interface LayoutModel {
	padding: number;
	titlebar: number;
	frame: number;
	border: number;
	controls: ControlBox[];
}

/**
 * Window width/height at which the wheel spans the full width with no spare height,
 * computed at a rem size inside the range the app scales across, so it holds at every size.
 */
export function idealAspectRatio(model: LayoutModel): number {
	const rem = REFERENCE_REM_PX;
	const windowWidth = 26 * rem;
	const wrapWidth = windowWidth - 2 * model.frame * rem - 2 * model.border;
	const padding = model.padding * rem;
	const wheelSize = Math.floor(wrapWidth - 2 * padding);
	const chromeHeight = (model.titlebar + model.frame) * rem + 2 * model.border;

	for (let wrapHeight = wheelSize + 2 * padding; wrapHeight < 4 * windowWidth; wrapHeight++) {
		const obstacles = model.controls.map((control) => {
			const width = control.width * rem;
			const left = control.anchor === "left"
				? control.inset * rem
				: wrapWidth - control.inset * rem - width;
			const bottom = wrapHeight - control.bottom * rem;
			return { left, top: bottom - control.height * rem, right: left + width, bottom };
		});
		const area = { left: padding, top: padding, width: wrapWidth - 2 * padding, height: wrapHeight - 2 * padding };
		if (fitWheelSize(area, obstacles, WHEEL_GAP) >= wheelSize) {
			return windowWidth / (wrapHeight + chromeHeight);
		}
	}
	return windowWidth / (wheelSize + 2 * padding + chromeHeight);
}
