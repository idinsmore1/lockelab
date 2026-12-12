import { describe, expect, it, vi } from "vitest";
import {
  createSaveTabCoordinator,
  type BroadcastChannelLike,
  type SaveTabEvent,
} from "./tabCoordinator";

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function createFakeChannelBus(): (name: string) => BroadcastChannelLike {
  const peers = new Set<{ onmessage: ((ev: { data: unknown }) => void) | null }>();
  return () => {
    const channel: BroadcastChannelLike = {
      onmessage: null,
      postMessage(message: unknown) {
        for (const peer of peers) {
          if (peer !== channel && peer.onmessage) {
            peer.onmessage({ data: message });
          }
        }
      },
      close() {
        peers.delete(channel);
      },
    };
    peers.add(channel);
    return channel;
  };
}

describe("SaveTabCoordinator", () => {
  it("coordinates two tabs so one file change produces one review and one accepted revision", () => {
    const storage = new MemoryStorage();
    const channelFactory = createFakeChannelBus();
    let now = 10_000;

    const tabA = createSaveTabCoordinator({
      tabId: "tab-A",
      storage,
      channelFactory,
      now: () => now,
      addWindowStorageListener: () => () => {},
    });
    const tabB = createSaveTabCoordinator({
      tabId: "tab-B",
      storage,
      channelFactory,
      now: () => now,
      addWindowStorageListener: () => () => {},
    });

    const eventsB: SaveTabEvent[] = [];
    tabB.subscribe((ev) => eventsB.push(ev));

    // Both tabs observe hash-1 for run-1: Tab A wins the claim, Tab B suppresses duplicate review.
    const claimA = tabA.tryClaimCandidate("run-1", "hash-1", "reviewing");
    const claimB = tabB.tryClaimCandidate("run-1", "hash-1", "reviewing");

    expect(claimA).toEqual({
      acquired: true,
      ownerTabId: "tab-A",
      alreadyAccepted: false,
      alreadyDismissed: false,
    });
    expect(claimB).toEqual({
      acquired: false,
      ownerTabId: "tab-A",
      alreadyAccepted: false,
      alreadyDismissed: false,
    });

    // Tab A accepts hash-1 -> Tab B is notified and future claims see alreadyAccepted: true.
    tabA.notifyAccepted("run-1", "hash-1", 3, "platinum.dsv");
    expect(eventsB.some((e) => e.type === "accepted" && e.sha256 === "hash-1" && e.revision === 3)).toBe(true);

    const claimBAfter = tabB.tryClaimCandidate("run-1", "hash-1", "applying");
    expect(claimBAfter.acquired).toBe(false);
    expect(claimBAfter.alreadyAccepted).toBe(true);

    // Editor-handled notification propagates to Tab B so it skips editor-written bytes.
    tabA.notifyEditorHandled("run-1", "hash-editor-write");
    expect(eventsB.some((e) => e.type === "editor-handled" && e.sha256 === "hash-editor-write")).toBe(true);

    tabA.dispose();
    tabB.dispose();
  });

  it("allows another tab to take over if the original tab's review lease expires", () => {
    const storage = new MemoryStorage();
    const channelFactory = createFakeChannelBus();
    let now = 1_000;

    const tabA = createSaveTabCoordinator({
      tabId: "tab-A",
      leaseMs: 5_000,
      storage,
      channelFactory,
      now: () => now,
      addWindowStorageListener: () => () => {},
    });
    const tabB = createSaveTabCoordinator({
      tabId: "tab-B",
      leaseMs: 5_000,
      storage,
      channelFactory,
      now: () => now,
      addWindowStorageListener: () => () => {},
    });

    expect(tabA.tryClaimCandidate("run-1", "hash-x", "reviewing").acquired).toBe(true);
    expect(tabB.tryClaimCandidate("run-1", "hash-x", "reviewing").acquired).toBe(false);

    // Advance clock past lease expiry (simulating crashed tab A).
    now += 6_000;
    expect(tabB.tryClaimCandidate("run-1", "hash-x", "reviewing").acquired).toBe(true);

    tabA.dispose();
    tabB.dispose();
  });

  it("propagates dismissed reviews so the second tab does not re-prompt for the same hash", () => {
    const storage = new MemoryStorage();
    const channelFactory = createFakeChannelBus();
    const listenerB = vi.fn();

    const tabA = createSaveTabCoordinator({
      tabId: "tab-A",
      storage,
      channelFactory,
      addWindowStorageListener: () => () => {},
    });
    const tabB = createSaveTabCoordinator({
      tabId: "tab-B",
      storage,
      channelFactory,
      addWindowStorageListener: () => () => {},
    });
    tabB.subscribe(listenerB);

    tabA.tryClaimCandidate("run-1", "hash-old", "reviewing");
    tabA.notifyDismissed("run-1", "hash-old");

    expect(listenerB).toHaveBeenCalledWith(
      expect.objectContaining({ type: "dismissed", runId: "run-1", sha256: "hash-old" }),
    );
    const secondAttempt = tabB.tryClaimCandidate("run-1", "hash-old", "reviewing");
    expect(secondAttempt.acquired).toBe(false);
    expect(secondAttempt.alreadyDismissed).toBe(true);

    tabA.dispose();
    tabB.dispose();
  });
});
