import { createContext, useContext } from "react";
import type { RunState } from "../types/run";

export interface CloudState {
  accountId: string | null;
  providers: string[];
  freshUntil?: number;
  pendingRuns?: () => Promise<RunState[]>;
  /** `pending` names the runs whose changes are not in the cloud yet. */
  deleteAccount?: () => Promise<"reauth" | "deleted" | { pending: string[] }>;
  status: string;
  busy: boolean;
  enrolled: string[];
  deleted: { id: string; deletedAt: number | null }[];
  conflicts: { id: string; remoteRevision?: number | null; local?: RunState | null; remote?: RunState | null }[];
  enable: (ids: string[]) => void;
  disable: (id: string) => void;
  removeFromCloud?: (id: string) => Promise<boolean>;
  resolve: (id: string, choice: "local" | "remote" | "copy") => void;
  restore: (id: string) => void;
  purge: (id: string) => void;
  refresh: () => void;
  logout: () => void;
  prompt: RunState[] | null;
  dismiss: (suppress: boolean) => void;
  first: boolean;
}
export const CloudContext = createContext<CloudState | undefined>(undefined);
export const useCloud = () => useContext(CloudContext);
export const cloudEnabled = import.meta.env.VITE_CLOUD_ENABLED === "true";
