import { useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "./Modal";
import { Download, ExternalLink, FileText, X } from "lucide-react";
import { systemFileURL, type MessageFile } from "../api";
import { tr } from "../pages/settings/systemText";

export const previewableImages = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const readable = (type: string) => type.startsWith("text/") || type === "application/json";

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

type ChatAttachmentProps = {
  name: string;
  size: number;
  photo?: string;
  view?: string;
  download?: string;
  remove?: () => void;
  multiple?: boolean;
};

export function ChatAttachment({ name, size, photo, view, download, remove, multiple }: ChatAttachmentProps) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState("");
  const openLabel = tr("Open {{name}}", { name });
  const downloadLabel = tr("Download {{name}}", { name });
  const removeLabel = tr("Remove {{name}}", { name });
  const caption = name + " · " + fileSize(size);
  const icon = "grid size-8 shrink-0 place-items-center rounded-full text-text-muted hover:bg-bg-hover hover:text-text";
  const downloadLink = download && (
    <a href={download} download={name} title={downloadLabel} aria-label={downloadLabel} className={icon}>
      <Download size={16} aria-hidden />
    </a>
  );
  const preview = photo && failed !== photo;
  const thumbnail = remove
    ? "h-20 min-w-16 max-w-36 sm:h-24 sm:max-w-44"
    : multiple ? "size-24 max-w-full sm:size-32" : "h-40 max-w-[min(100%,18rem)] sm:h-48 sm:max-w-[min(100%,24rem)]";
  return (
    <li className="relative max-w-full shrink-0 text-xs">
      {preview ? (
        <button type="button" aria-label={openLabel} aria-haspopup="dialog" title={caption} onClick={() => setOpen(true)}
          className="block max-w-full overflow-hidden rounded-xl bg-bg-input ring-1 ring-border transition-opacity hover:opacity-85">
          <img src={photo} alt={name} onError={() => setFailed(photo)} className={"block object-cover " + thumbnail} />
        </button>
      ) : (
        <div className="flex w-56 max-w-full items-center gap-2 rounded-xl border border-border bg-bg-card py-2 pl-2.5 pr-1.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-bg-hover text-text-muted"><FileText size={18} aria-hidden /></span>
          <div className="min-w-0 flex-1">
            {view ? <a href={view} target="_blank" rel="noopener noreferrer" className="block truncate text-text hover:underline" title={name}>{name}</a>
              : <span className="block truncate text-text" title={name}>{name}</span>}
            <span className="text-text-muted">{fileSize(size)}</span>
          </div>
          {downloadLink}
        </div>
      )}
      {remove && (
        <button type="button" title={removeLabel} aria-label={removeLabel} onClick={remove}
          className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full border border-white/25 bg-black/80 text-white shadow-sm hover:bg-black">
          <X size={14} aria-hidden />
        </button>
      )}
      {open && preview && createPortal(
        <Modal open onClose={() => setOpen(false)} ariaLabel={name} width="max-w-4xl">
          <header className="flex shrink-0 items-center gap-1 px-3 py-2">
            <h2 className="min-w-0 flex-1 truncate text-sm text-text" title={name}>{name}</h2>
            <span className="shrink-0 text-xs text-text-muted">{fileSize(size)}</span>
            {view && <a href={view} target="_blank" rel="noopener noreferrer" aria-label={openLabel} title={openLabel} className={icon}>
              <ExternalLink size={16} aria-hidden />
            </a>}
            {downloadLink}
            <button type="button" className={icon} aria-label={tr("Close")} onClick={() => setOpen(false)}><X size={18} aria-hidden /></button>
          </header>
          <img src={photo} alt={name} className="min-h-0 max-h-[80dvh] w-full bg-bg object-contain" />
        </Modal>, document.body,
      )}
    </li>
  );
}

/** The files of a message. Without a project they are the stand-ins of a test run, which are not kept. */
export function MessageFiles({ files, projectId, label, chat }: { chat?: boolean; files?: MessageFile[]; projectId?: string; label?: string }) {
  if (!files?.length) return null;
  return (
    <ul aria-label={label ?? tr("Files")} className={chat ? "flex flex-wrap items-start gap-2" : "flex flex-wrap gap-2"}>
      {files.map((f) => {
        const view = projectId && (previewableImages.includes(f.mimeType) || readable(f.mimeType)) ? systemFileURL(projectId, f.ref, true) : undefined;
        if (chat && projectId) return (
          <ChatAttachment key={f.ref} name={f.filename} size={f.size} multiple={files.length > 1}
            photo={previewableImages.includes(f.mimeType) ? view : undefined} view={view} download={systemFileURL(projectId, f.ref)} />
        );
        return (
          <li key={f.ref} className="max-w-full overflow-hidden rounded-lg border border-border bg-bg-card text-xs">
            {view && previewableImages.includes(f.mimeType) && (
              <a href={view} target="_blank" rel="noopener noreferrer" title={tr("Open {{name}}", { name: f.filename })}>
                <img src={view} alt={f.filename} loading="lazy" className="block max-h-48 max-w-full object-contain" />
              </a>
            )}
            <span className="flex min-w-0 items-center gap-2 px-3 py-2">
              <FileText size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
              {view ? (
                <a href={view} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-text hover:text-accent" title={f.filename}>
                  {f.filename}
                </a>
              ) : (
                <span className="min-w-0 truncate" title={f.filename}>
                  {f.filename}
                </span>
              )}
              <span className="shrink-0 text-text-muted">{fileSize(f.size)}</span>
              {projectId && (
                <a href={systemFileURL(projectId, f.ref)} download={f.filename} aria-label={tr("Download {{name}}", { name: f.filename })} className="shrink-0 text-text-muted hover:text-accent">
                  <Download size={14} aria-hidden="true" />
                </a>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
