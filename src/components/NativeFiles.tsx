import { useEffect, useId, useRef, useState } from "react";
import { FileText, Paperclip, Plus } from "lucide-react";
import { tr } from "../pages/settings/systemText";
import { ChatAttachment, previewableImages } from "./MessageFiles";
import type { OperatorUpload } from "../api";

export async function readUploads(files: File[]): Promise<OperatorUpload[]> {
  if (files.length > 10 || files.reduce((total,file)=>total+file.size,0)>25*1024*1024)
    throw Error(tr("Choose up to 10 files totaling 25 MiB."));
  return Promise.all(files.map(file=>new Promise<OperatorUpload>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(reader.error);
    reader.onload=()=>resolve({filename:file.name,mimeType:file.type,data:String(reader.result).split(",")[1] ?? ""});
    reader.readAsDataURL(file);
  })));
}

type FileProps = { files: File[]; change: (files: File[]) => void; busy: boolean };

function FileInput({ files, change, busy, inputRef }: FileProps & { inputRef?: React.Ref<HTMLInputElement> }) {
  return (
    <input ref={inputRef} type="file" multiple disabled={busy} className={inputRef ? "hidden" : "sr-only"}
      aria-label={tr("Attach files")} onChange={e => {
        const picked = Array.from(e.currentTarget.files ?? []);
        e.currentTarget.value = "";
        if (picked.length) change([...files, ...picked]);
      }} />
  );
}

export function ChatAttachmentMenu(props: FileProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const item = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    if (props.busy) {
      setOpen(false);
      return;
    }
    item.current?.focus({ preventScroll: true });
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open, props.busy]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div className="relative" ref={root} onKeyDown={e => {
      if (open && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setOpen(true);
      }
    }}>
      <button ref={trigger} type="button" aria-label={tr("Add to message")} title={tr("Add to message")}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        disabled={props.busy} onClick={() => setOpen(!open)}
        className="grid size-9 place-items-center rounded-full text-text-muted hover:bg-bg-hover hover:text-text aria-expanded:bg-bg-hover aria-expanded:text-text focus-visible:outline-2 focus-visible:outline-text-muted">
        <Plus size={20} aria-hidden />
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={tr("Add to message")}
          className="absolute bottom-full -left-1 z-20 mb-2 w-max rounded-xl border border-border bg-bg-card p-1 shadow-lg">
          <button type="button" role="menuitem" ref={item}
            className="flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-sm text-text hover:bg-bg-hover focus-visible:bg-bg-hover focus-visible:outline-2 focus-visible:outline-text-muted"
            onClick={() => {
              close();
              input.current?.click();
            }}>
            <Paperclip size={16} aria-hidden />
            {tr("Attach files")}
          </button>
        </div>
      )}
      <FileInput {...props} inputRef={input} />
    </div>
  );
}

function usePhotoURL(file: File) {
  const [url, show] = useState("");
  useEffect(() => {
    if (!URL.createObjectURL || (!previewableImages.includes(file.type) && file.type !== "image/avif")) return;
    const source = URL.createObjectURL(file);
    show(source);
    return () => { URL.revokeObjectURL(source); show(""); };
  }, [file]);
  return url;
}

function ChatUpload({ file, remove, multiple }: { file: File; remove?: () => void; multiple: boolean }) {
  const photo = usePhotoURL(file);
  return <ChatAttachment name={file.name} size={file.size} photo={photo} remove={remove} multiple={multiple} />;
}

export function ChatUploads({ files, change }: { files: File[]; change?: FileProps["change"] }) {
  if (!files.length) return null;
  return (
    <ul aria-label={tr("Files")} className={change
      ? "mb-2 flex items-start gap-3.5 overflow-x-auto overscroll-x-contain pl-1.5 pr-2.5 py-2.5 [scrollbar-width:thin]"
      : "flex flex-wrap items-start gap-2"}>
      {files.map((file, i) => (
        <ChatUpload key={i} file={file} multiple={files.length > 1}
          remove={change && (() => change(files.filter((_, index) => index !== i)))} />
      ))}
    </ul>
  );
}

function FilePreview({ file }: { file: File }) {
  const url = usePhotoURL(file);
  return url ? <img src={url} alt="" className="size-10 shrink-0 rounded object-cover" /> : <FileText size={20} className="shrink-0" />;
}

function AttachedFiles({ files, change, busy }: FileProps) {
  return files.map((file, i) => (
    <button type="button" className="flex min-w-0 max-w-48 items-center gap-2 rounded-lg border border-border bg-bg-card px-2.5 py-1.5 hover:border-accent" key={i} disabled={busy}
      title={file.name} aria-label={tr("Remove {{name}}", {name: file.name})} onClick={() => change(files.filter((_, index) => index !== i))}>
      <FilePreview file={file} />
      <span className="min-w-0 text-left"><span className="block truncate text-text">{file.name}</span>
        {file.size >= 1048576 ? (file.size / 1048576).toFixed(1) + " MiB" : Math.ceil(file.size / 1024) + " KiB"}
      </span><span aria-hidden="true">×</span>
    </button>
  ));
}

export function NativeFiles(props: FileProps) {
  return <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
    <label className="inline-flex cursor-pointer items-center gap-2 rounded-full p-2 text-text-muted hover:bg-bg-hover hover:text-text focus-within:ring-2 focus-within:ring-accent">
      <Paperclip size={15} />
      {tr("Attach files")}
      <FileInput {...props} />
    </label>
    <AttachedFiles {...props} />
  </div>;
}
