import { useRef, useState } from "react";
import { projectSystems, type Interaction } from "../api";

import { readUploads } from "../components/NativeFiles";

// A transport retry must refer to the same delivery, even if the response
// was lost after Core accepted it. Editing the input starts a new request.
export function useNativeMessage(project: string, onReceipt: (item: Interaction) => void, draftKey?: string) {
  const [message, setText] = useState(() => {
    try {
      return (draftKey && sessionStorage.getItem(draftKey)) || "";
    } catch {
      return "";
    }
  });
  const [files, select] = useState<File[]>([]);
  function setFiles(files: File[]) {
    retry.current = null;
    select(files);
    setError("");
  }
  const [sending, setSending] = useState(false);
  const [sendError, setError] = useState("");
  const retry = useRef<{ identity: string; key: string } | null>(null);
  const busy = useRef(false);
  function setMessage(text: string) {
    retry.current = null;
    setError("");
    if (draftKey)
      try {
        if (text) sessionStorage.setItem(draftKey, text);
        else sessionStorage.removeItem(draftKey);
      } catch {
        /* Storage is optional. */
      }
    setText(text);
  }
  async function send(target: Parameters<typeof projectSystems.receive>[2], ...expectedAgent: [number?]) {
    if (busy.current || !message.trim()) return;
    busy.current = true;
    setSending(true);
    setError("");
    // A navigation can cancel the response after Server accepted the send.
    // Once submitted, never restore this text as an unsent message.
    const identity = JSON.stringify([project, target, expectedAgent, message]);
    if (draftKey)
      try {
        sessionStorage.removeItem(draftKey);
      } catch {}
    try {
      if (retry.current?.identity !== identity) {
        const key = crypto.getRandomValues(new Uint32Array(4)).join("-");
        retry.current = { identity, key };
      }
      const item = files.length
        ? await projectSystems.receive(
            project,
            retry.current.key,
            target,
            message,
            expectedAgent[0],
            await readUploads(files),
          )
        : await projectSystems.receive(project, retry.current.key, target, message, ...expectedAgent);
      if (item.problem) setError(item.problem);
      else {
        setMessage("");
        setFiles([]);
      }
      onReceipt(item);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  return { files, setFiles, message, setMessage, sending, sendError, send };
}
