import { invoke } from "@tauri-apps/api/core";
import { Picker } from "./picker";
import { oklchToHex, hexToOklch, type Oklch } from "./color";
import { initWindowControls } from "./window";
import { startCsp, pushColor, reconnect, setStatusCallback, setColorFromCspCallback, type CspStatus } from "./csp";
import { initSettings } from "./settings";

interface SavedState {
    color: [number, number, number];
    always_on_top: boolean;
}

interface AppState {
    color: Oklch;
    alwaysOnTop: boolean;
}

const DEFAULT: AppState = {
    color: { l: 0.72, c: 0.15, h: 30 },
    alwaysOnTop: true,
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
        };
    }

    const state: AppState = {
        color: { l: saved.color[0], c: saved.color[1], h: saved.color[2] },
        alwaysOnTop: saved.always_on_top,
    };

    // Debounced for color drags; immediate for toggle events and on-close flush.
    let saveTimer = 0;
    async function flushSave(): Promise<void> {
        window.clearTimeout(saveTimer);
        try {
            await invoke("state_save", {
                color: [state.color.l, state.color.c, state.color.h] as [number, number, number],
                alwaysOnTop: state.alwaysOnTop,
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
        onPinChange: (v) => { state.alwaysOnTop = v; void flushSave(); },
        onClose: flushSave,
    });

    const canvas = document.querySelector<HTMLCanvasElement>("#picker-canvas")!;
    const wrap = document.querySelector<HTMLElement>("#picker-wrap")!;
    const hexEl = document.querySelector<HTMLInputElement>("#hex")!;
    const swatch = document.querySelector<HTMLElement>("#swatch")!;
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

    let initialized = false;
    let updatingFromCsp = false;

    picker.onChange = (c) => {
        state.color = c;
        const hex = oklchToHex(c.l, c.c, c.h);
        if (document.activeElement !== hexEl) hexEl.value = hex;
        swatch.style.background = hex;
        if (!updatingFromCsp) pushColor(c);
        if (initialized) scheduleSave();
    };

    setColorFromCspCallback((incoming) => {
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

    const fit = () => {
        const size = Math.max(40, Math.min(wrap.clientWidth, wrap.clientHeight));
        picker.resize(size);
    };
    new ResizeObserver(fit).observe(wrap);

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
