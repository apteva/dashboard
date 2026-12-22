import { Pause, Play, SkipBack, SkipForward, Radio } from "lucide-react";
import type { Replay } from "./usePlayback";

export function ReplayBar({ state: r, control, isolated }: { isolated?:boolean; state: Replay; control: (next: Partial<Replay> | null) => void }) {
  const last = r.events.length - 1;
  const seek = (index: number) => control({ index, playing: false });
  return (
    <div className="scope replay" aria-label="Playback controls">
      <b>
        {r.finished ? "Finished" : "Replay"} · {r.index + 1}/{last + 1}
      </b>
      <button aria-label="Previous event" disabled={!r.index} onClick={() => seek(r.index - 1)}>
        <SkipBack />
      </button>
      <button
        aria-label={r.playing ? "Pause replay" : "Play replay"}
        onClick={() => control(r.finished ? { index: 0, playing: true } : { playing: !r.playing })}
      >
        {r.playing ? <Pause /> : <Play />}
      </button>
      <button aria-label="Next event" disabled={r.index === last} onClick={() => seek(r.index + 1)}>
        <SkipForward />
      </button>
      <input
        aria-label="Replay position"
        type="range"
        min="0"
        max={last}
        value={r.index}
        onChange={(e) => seek(+e.target.value)}
      />
      <select aria-label="Replay speed" value={r.speed} onChange={(e) => control({ speed: +e.target.value })}>
        {[0.5, 1, 2, 4].map((v) => (
          <option key={v} value={v}>
            {v}×
          </option>
        ))}
      </select>
      {!isolated && <button className="cta" onClick={() => control(null)}>
        <Radio />
        Back to live
      </button>}
      <span className="dim">
        {isolated ? "Simulation" : "Recorded events on today’s layout"} · {new Date(r.events[r.index].time!).toLocaleString()}
      </span>
    </div>
  );
}
export function Pager({
  name,
  data,
  onPage,
}: {
  name: string;
  data: { index: number; pages: number };
  onPage: (i: number) => void;
}) {
  if (data.pages === 1) return null;
  return (
    <span className="paging">
      <button aria-label={"Previous " + name} disabled={!data.index} onClick={() => onPage(data.index - 1)}>
        ‹
      </button>
      {data.index + 1}/{data.pages}
      <button
        aria-label={"Next " + name}
        disabled={data.index + 1 === data.pages}
        onClick={() => onPage(data.index + 1)}
      >
        ›
      </button>
    </span>
  );
}
