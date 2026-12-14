// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { SaveMonitorPill } from "./SaveMonitorBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => {};

describe("SaveMonitorPill interactions", () => {
  it("tries reconnect first when clicking the attention pause pill, then falls back to manual import only on failure or unsupported picker", async () => {
    const clickPausePill = async (opts: {
      status?: "paused_permission" | "paused_reconnect" | "error";
      canUseNativePicker: boolean;
      reconnectResult?: "reconnected" | "cancelled" | "failed";
    }) => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      const onReconnect = vi.fn(async () => opts.reconnectResult ?? "reconnected");
      const onOpenManualImport = vi.fn();

      act(() => {
        root.render(
          <SaveMonitorPill
            enabled
            status={opts.status ?? "paused_permission"}
            statusDetail="Access needed."
            canUseNativePicker={opts.canUseNativePicker}
            linkedFileName="platinum.sav"
            pausedAfterActiveDownload={false}
            pendingCandidate={null}
            onToggleEnabled={noop}
            onCheckNow={noop}
            onReconnect={onReconnect}
            onResumePreviousFile={noop}
            onOpenSaveImport={noop}
            onOpenManualImport={onOpenManualImport}
            onUnlink={noop}
            onOpenPendingReview={noop}
            onCancelPending={noop}
          />,
        );
      });

      const primaryBtn = container.querySelector("button");
      expect(primaryBtn).not.toBeNull();
      await act(async () => {
        primaryBtn?.click();
        await Promise.resolve();
      });

      act(() => root.unmount());
      container.remove();
      return { onReconnect, onOpenManualImport };
    };

    const onFailed = await clickPausePill({ canUseNativePicker: true, reconnectResult: "failed" });
    expect(onFailed.onReconnect).toHaveBeenCalledTimes(1);
    expect(onFailed.onOpenManualImport).toHaveBeenCalledTimes(1);

    const onReconnected = await clickPausePill({ canUseNativePicker: true, reconnectResult: "reconnected" });
    expect(onReconnected.onReconnect).toHaveBeenCalledTimes(1);
    expect(onReconnected.onOpenManualImport).not.toHaveBeenCalled();

    const onCancelled = await clickPausePill({ canUseNativePicker: true, reconnectResult: "cancelled" });
    expect(onCancelled.onReconnect).toHaveBeenCalledTimes(1);
    expect(onCancelled.onOpenManualImport).not.toHaveBeenCalled();

    const onErrorFailed = await clickPausePill({ status: "error", canUseNativePicker: true, reconnectResult: "failed" });
    expect(onErrorFailed.onReconnect).toHaveBeenCalledTimes(1);
    expect(onErrorFailed.onOpenManualImport).toHaveBeenCalledTimes(1);

    const onUnsupported = await clickPausePill({ canUseNativePicker: false });
    expect(onUnsupported.onReconnect).not.toHaveBeenCalled();
    expect(onUnsupported.onOpenManualImport).toHaveBeenCalledTimes(1);
  });
});
