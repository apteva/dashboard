import { useEffect, useState } from "react";
import { memoryLevels, type MemoryLevelsInfo } from "../../api";
import { DEFAULT_MEMORY_LEVEL } from "./memoryLevels";

let cached: MemoryLevelsInfo | null = null;
let pending: Promise<MemoryLevelsInfo> | null = null;

/** Whether this server's Core has memory levels, and the level to preselect.
 * Until it is known, and on a server from before levels, `supported` is false
 * and callers keep the older on/off switch. */
export function useMemoryLevels(): MemoryLevelsInfo {
  const [info, setInfo] = useState<MemoryLevelsInfo>(cached || { supported: false, levels: [], default: DEFAULT_MEMORY_LEVEL });
  useEffect(() => {
    if (cached?.supported) return;
    let live = true;
    pending ||= memoryLevels.info().finally(() => { pending = null; });
    pending.then((next) => { cached = next; if (live) setInfo(next); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return info;
}

export function resetMemoryLevelsForTests() { cached = null; pending = null; }
