import { Paperclip } from "lucide-react";
import { tr } from "../pages/settings/systemText";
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

export function NativeFiles({files,change,busy}:{files: File[];change:(files: File[])=>void;busy:boolean}) {
  return <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg p-2 hover:bg-bg-hover focus-within:ring-2">
      <Paperclip size={15}/>{tr("Attach files")}
      <input type="file" className="sr-only" multiple disabled={busy} onChange={e=>{
        change([...files,...Array.from(e.currentTarget.files ?? [])]);
        e.currentTarget.value="";
      }}/>
    </label>
    {files.map((f,i)=><button type="button" className="max-w-48 truncate rounded-lg border border-border px-2 py-1" key={i} disabled={busy}
      aria-label={tr("Remove {{name}}",{name:f.name})} onClick={()=>change(files.filter((_,index)=>index!==i))}>{f.name} ×</button>)}
  </div>;
}
