import { Download, FileText } from "lucide-react";
import { systemFileURL, type MessageFile } from "../api";
import { tr } from "../pages/settings/systemText";

const images = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const readable = (type: string) => type.startsWith("text/") || type === "application/json";

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

/** The files of a message. Without a project they are the stand-ins of a test run, which are not kept. */
export function MessageFiles({ files, projectId, label }: { files?: MessageFile[]; projectId?: string; label?: string }) {
  if (!files?.length) return null;
  return (
    <ul aria-label={label ?? tr("Files")} className="flex flex-wrap gap-2">
      {files.map((f) => {
        const view = projectId && (images.includes(f.mimeType) || readable(f.mimeType)) ? systemFileURL(projectId, f.ref, true) : undefined;
        return (
          <li key={f.ref} className="max-w-full overflow-hidden rounded-lg border border-border bg-bg-card text-xs">
            {view && images.includes(f.mimeType) && (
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
