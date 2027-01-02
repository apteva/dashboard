import { Field, Choices, Amount, field, grid, muted } from "./SystemFields";
import type { Schedule } from "./systemTypes";
import { tr, trAll } from "./systemText";

const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const dayNames = {
  monday: "Monday", tuesday: "Tuesday", wednesday: "Wednesday", thursday: "Thursday", friday: "Friday", saturday: "Saturday", sunday: "Sunday",
};
/** The minutes that fit into an hour. */
const minutes = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30];
const everyNames = { hour: "Every hour", day: "Every day", week: "Every week", month: "Every month" };
const zones = (() => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
})();

/** Monday at 09:00 where the person is. */
export function newSchedule(every: Schedule["every"] = "week"): Schedule {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return { every, ...(every === "week" ? { on: ["monday"] } : every === "month" ? { day: 1 } : {}), at: "09:00", ...(timezone && timezone !== "UTC" ? { timezone } : {}) };
}

export function ScheduleFields({ name, value, update }: { name: string; value: Schedule; update: (s: Schedule) => void }) {
  const listed = value.timezone && !zones.includes(value.timezone) ? [value.timezone, ...zones] : zones;
  return (
    <div className="space-y-3">
      <div className={grid}>
        <Field
          label={tr("{{name}} repeats", { name })}
          options={[...minutes.map((n) => n + "m"), ...Object.keys(everyNames)]}
          labels={{ ...trAll(everyNames), ...Object.fromEntries(minutes.map((n) => [n + "m", n === 1 ? tr("Every minute") : tr("Every {{n}} minutes", { n })])) }}
          value={value.every}
          onChange={(every) => {
            // Minutes need no time of day.
            if (every.endsWith("m")) return update({ every });
            const { on, day, ...rest } = value;
            const { on: weekly, day: monthly, ...fresh } = newSchedule(every);
            update({ ...(value.at ? rest : fresh), every, ...(weekly ? { on: weekly } : {}), ...(monthly ? { day: monthly } : {}) });
          }}
        />
        {value.at && <><label className={muted + " block min-w-0"}>
          {value.every === "hour" ? tr("Time (only the minutes count)") : tr("Time")}
          <input
            type="time"
            aria-label={tr("{{name}} time", { name })}
            className={field}
            value={value.at}
            onChange={(e) => e.target.value && update({ ...value, at: e.target.value.slice(0, 5) })}
          />
        </label>
        <Field
          label={tr("{{name}} time zone", { name })}
          options={["UTC", ...listed.filter((z) => z !== "UTC")]}
          value={value.timezone || "UTC"}
          onChange={(z) => update({ ...value, timezone: z === "UTC" ? undefined : z })}
        /></>}
        {value.every === "month" && (
          <Amount
            label={tr("{{name}} day of the month", { name })}
            min={1}
            max={31}
            value={value.day}
            update={(day) => update({ ...value, day })}
          />
        )}
      </div>
      {value.every === "week" && (
        <Choices
          label={tr("{{name}} days", { name })}
          options={[...weekdays]}
          labels={trAll(dayNames)}
          values={value.on}
          update={(on) => update({ ...value, on: weekdays.filter((d) => on.includes(d)) })}
        />
      )}
    </div>
  );
}
