import { invoke } from "@tauri-apps/api/core";
import { Picker } from "./picker";
import { oklchToHex, hexToOklch, type Oklch } from "./color";
import { initWindowControls } from "./window";
import { startCsp, pushColor, reconnect, setStatusCallback, setColorFromCspCallback, type CspStatus } from "./csp";
import { initSettings } from "./settings";
import { fitWheelSize, idealAspectRatio, WHEEL_GAP, type LayoutModel } from "./layout";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize } from "@tauri-apps/api/dpi";

interface SavedState {
    color: [number, number, number];
    always_on_top: boolean;
    aspect_locked: boolean;
}

interface AppState {
    color: Oklch;
    alwaysOnTop: boolean;
    aspectLocked: boolean;
}

const DEFAULT: AppState = {
    color: { l: 0.72, c: 0.15, h: 30 },
    alwaysOnTop: true,
    aspectLocked: false,
};

window.addEventListener("DOMContentLoaded", () => { void init(); });

async function init(): Promise<void> {
    // Load persisted state, fall back to defaults on any error.
    let saved: SavedState;
    try {
        saved = await invoke<SavedState>("state_load");
    } catch {
        saved = {
            color: [DEFAULT.color.l, DEFAULT.color.c, DEFAULT.color.h],
            always_on_top: DEFAULT.alwaysOnTop,
            aspect_locked: DEFAULT.aspectLocked,
        };
    }

    const state: AppState = {
        color: { l: saved.color[0], c: saved.color[1], h: saved.color[2] },
        alwaysOnTop: saved.always_on_top,
        aspectLocked: saved.aspect_locked,
    };

    // Debounced for color drags; immediate for toggle events and on-close flush.
    let saveTimer = 0;
    async function flushSave(): Promise<void> {
        window.clearTimeout(saveTimer);
        try {
            await invoke("state_save", {
                color: [state.color.l, state.color.c, state.color.h] as [number, number, number],
                alwaysOnTop: state.alwaysOnTop,
                aspectLocked: state.aspectLocked,
            });
        } catch (e) {
            console.warn("state_save failed:", e);
        }
    }
    function scheduleSave(): void {
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => void flushSave(), 600);
    }

    initWindowControls({
        pinned: state.alwaysOnTop,
        aspectLocked: state.aspectLocked,
        onPinChange: (v) => { state.alwaysOnTop = v; void flushSave(); },
        onAspectLockChange: (locked) => { state.aspectLocked = locked; void applyAspectLock(true); void flushSave(); },
        onClose: flushSave,
    });

    const canvas = document.querySelector<HTMLCanvasElement>("#picker-canvas")!;
    const wrap = document.querySelector<HTMLElement>("#picker-wrap")!;
    const hexEl = document.querySelector<HTMLInputElement>("#hex")!;
    const slotEls = [
        document.querySelector<HTMLElement>("#swatch-main")!,
        document.querySelector<HTMLElement>("#swatch-sub")!,
    ];
    const dot = document.querySelector<HTMLElement>("#csp-dot")!;

    let cspConnected = false;
    setStatusCallback((s: CspStatus) => {
        cspConnected = s.connected;
        dot.classList.toggle("connected", s.connected);
        dot.classList.toggle("error", !s.connected && s.reason !== "");
        const label = s.connected
            ? "CSP: connected"
            : s.reason
                ? `CSP: ${s.reason}`
                : "CSP: not connected";
        dot.title = label;
    });

    initSettings(() => reconnect());

    const picker = new Picker(canvas, state.color);

    let activeSlot = 0;
    const slotHex = [oklchToHex(state.color.l, state.color.c, state.color.h), "#FFFFFF"];
    const renderSlots = () => {
        slotEls.forEach((el, i) => {
            el.style.background = slotHex[i];
            el.classList.toggle("active", i === activeSlot);
        });
    };
    renderSlots();

    let initialized = false;
    let updatingFromCsp = false;

    picker.onChange = (c) => {
        state.color = c;
        const hex = oklchToHex(c.l, c.c, c.h);
        if (document.activeElement !== hexEl) hexEl.value = hex;
        slotHex[activeSlot] = hex;
        renderSlots();
        if (!updatingFromCsp) pushColor(c);
        if (initialized) scheduleSave();
    };

    setColorFromCspCallback(({ colorIndex, main, sub }) => {
        activeSlot = colorIndex === 0 ? 0 : 1;
        const incoming = activeSlot === 0 ? main : sub;
        const other = activeSlot === 0 ? sub : main;
        slotHex[1 - activeSlot] = oklchToHex(other.l, other.c, other.h);
        renderSlots();

        const cur = picker.getColor();

        // When chroma is negligible the hue is undefined (e.g. black → CSP reports H=0).
        // Preserve the user's current hue so the ring doesn't jump.
        const next: typeof incoming = incoming.c < 0.005
            ? { ...incoming, h: cur.h }
            : incoming;

        // Skip if the color hasn't changed meaningfully; catches CSP echoing back what we
        // just sent (roundtrip through HSL quantisation keeps the diff well below 0.002).
        const rawDh = Math.abs(next.h - cur.h) % 360;
        const dh = rawDh > 180 ? 360 - rawDh : rawDh;
        if (Math.abs(next.l - cur.l) < 0.002 &&
            Math.abs(next.c - cur.c) < 0.002 &&
            (next.c < 0.005 || dh < 0.5)) return;

        updatingFromCsp = true;
        picker.setColor(next);
        updatingFromCsp = false;
    });

    wrap.addEventListener("pointerleave", () => {
        if (cspConnected && state.alwaysOnTop) void invoke("focus_csp_window");
    });

    const controls = [
        document.querySelector<HTMLElement>("#swatches")!,
        hexEl,
    ];
    const fit = () => {
        const style = getComputedStyle(wrap);
        const wrapBox = wrap.getBoundingClientRect();
        const left = parseFloat(style.paddingLeft);
        const top = parseFloat(style.paddingTop);
        const obstacles = controls.map((el) => {
            const box = el.getBoundingClientRect();
            return {
                left: box.left - wrapBox.left - wrap.clientLeft,
                top: box.top - wrapBox.top - wrap.clientTop,
                right: box.right - wrapBox.left - wrap.clientLeft,
                bottom: box.bottom - wrapBox.top - wrap.clientTop,
            };
        });
        const size = fitWheelSize(
            {
                left,
                top,
                width: wrap.clientWidth - left - parseFloat(style.paddingRight),
                height: wrap.clientHeight - top - parseFloat(style.paddingBottom),
            },
            obstacles,
            WHEEL_GAP,
        );
        picker.resize(size);
    };
    new ResizeObserver(fit).observe(wrap);

    const measureLayout = (): LayoutModel => {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        const wrapBox = wrap.getBoundingClientRect();
        const wrapStyle = getComputedStyle(wrap);
        return {
            padding: parseFloat(wrapStyle.paddingLeft) / rem,
            titlebar: document.querySelector<HTMLElement>("#titlebar")!.offsetHeight / rem,
            frame: parseFloat(getComputedStyle(document.body).paddingLeft) / rem,
            border: wrap.clientLeft,
            controls: [
                { el: controls[0], anchor: "left" as const },
                { el: controls[1], anchor: "right" as const },
            ].map(({ el, anchor }) => {
                const box = el.getBoundingClientRect();
                return {
                    anchor,
                    inset: (anchor === "left"
                        ? box.left - wrapBox.left - wrap.clientLeft
                        : wrapBox.right - wrap.clientLeft - box.right) / rem,
                    bottom: (wrapBox.bottom - wrap.clientTop - box.bottom) / rem,
                    width: box.width / rem,
                    height: box.height / rem,
                };
            }),
        };
    };

    async function applyAspectLock(resizeNow: boolean): Promise<void> {
        if (!state.aspectLocked) {
            await invoke("window_set_aspect_ratio", { ratio: null });
            return;
        }
        const ratio = idealAspectRatio(measureLayout());
        await invoke("window_set_aspect_ratio", { ratio });
        if (resizeNow) {
            const width = window.innerWidth;
            await getCurrentWindow().setSize(new LogicalSize(width, Math.round(width / ratio)));
        }
    }

    const scaleRoot = () => {
        const px = Math.max(8, Math.min(18, Math.min(window.innerWidth, window.innerHeight) / 26));
        document.documentElement.style.fontSize = px + "px";
    };
    scaleRoot();
    window.addEventListener("resize", scaleRoot);

    requestAnimationFrame(() => {
        fit();
        picker.onChange(picker.getColor());
        initialized = true;
        void applyAspectLock(false);
    });

    void startCsp();
    void invoke("window_show");

    const commitHex = () => {
        const parsed = hexToOklch(hexEl.value);
        hexEl.classList.toggle("invalid", parsed === null);
        if (parsed === null) return false;
        const current = picker.getColor();
        const currentHex = oklchToHex(current.l, current.c, current.h);
        const typedHex = oklchToHex(parsed.l, parsed.c, parsed.h);
        if (typedHex === currentHex) {
            hexEl.value = currentHex;
            return true;
        }
        picker.setColor(parsed.c < 0.005 ? { ...parsed, h: current.h } : parsed);
        hexEl.value = oklchToHex(state.color.l, state.color.c, state.color.h);
        return true;
    };

    let selectOnMouseUp = false;
    hexEl.addEventListener("mousedown", () => { selectOnMouseUp = document.activeElement !== hexEl; });
    hexEl.addEventListener("mouseup", (e) => {
        if (selectOnMouseUp) e.preventDefault();
        selectOnMouseUp = false;
    });
    hexEl.addEventListener("focus", () => hexEl.select());
    hexEl.addEventListener("input", () => hexEl.classList.remove("invalid"));
    hexEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            if (commitHex()) hexEl.select();
        } else if (e.key === "Escape") {
            hexEl.value = oklchToHex(state.color.l, state.color.c, state.color.h);
            hexEl.classList.remove("invalid");
            hexEl.blur();
        }
    });
    hexEl.addEventListener("blur", () => {
        if (!commitHex()) {
            hexEl.value = oklchToHex(state.color.l, state.color.c, state.color.h);
            hexEl.classList.remove("invalid");
        }
    });
}
