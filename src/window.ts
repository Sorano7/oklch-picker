import { getCurrentWindow } from "@tauri-apps/api/window";

export interface WindowControlsInit {
    pinned?: boolean;
    aspectLocked?: boolean;
    onPinChange?: (v: boolean) => void;
    onAspectLockChange?: (locked: boolean) => void;
    onClose?: () => Promise<void>;
}

export function initWindowControls(init: WindowControlsInit = {}): void {
    const win = getCurrentWindow();

    document.querySelector("#close-btn")?.addEventListener("click", () => {
        void (async () => {
            await init.onClose?.();
            await win.close();
        })();
    });

    const aspectBtn = document.querySelector<HTMLElement>("#aspect-btn");
    let aspectLocked = init.aspectLocked ?? false;
    const renderAspect = () => {
        aspectBtn?.classList.toggle("active", aspectLocked);
        if (aspectBtn) aspectBtn.title = `Lock aspect ratio: ${aspectLocked ? "on" : "off"}`;
    };
    renderAspect();
    aspectBtn?.addEventListener("click", () => {
        aspectLocked = !aspectLocked;
        renderAspect();
        init.onAspectLockChange?.(aspectLocked);
    });

    document.querySelector("#min-btn")?.addEventListener("click", () => {
        void win.minimize();
    });

    const pinBtn = document.querySelector<HTMLElement>("#pin-btn");
    let pinned = init.pinned ?? true;
    if (pinBtn) {
        pinBtn.classList.toggle("active", pinned);
        pinBtn.title = pinned ? "Always on top: on" : "Always on top: off";
        void win.setAlwaysOnTop(pinned);
    }
    pinBtn?.addEventListener("click", () => {
        pinned = !pinned;
        pinBtn.classList.toggle("active", pinned);
        pinBtn.title = pinned ? "Always on top: on" : "Always on top: off";
        void win.setAlwaysOnTop(pinned);
        init.onPinChange?.(pinned);
    });

    document.querySelectorAll<HTMLElement>("[data-resize]").forEach((el) => {
        el.addEventListener("pointerdown", (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            void win.startResizeDragging(el.dataset.resize as never);
        });
    });
}
