import { describe, expect, test } from "bun:test";
import { listRows, nativeWidgetDefinitions, type NativeWidgetContext } from "./NativeWidgets";

describe("built-in widget heights", () => {
  test("a list with a set height shows as many rows as fit in it", () => {
    expect(listRows({ max_rows: 6 }, 2)).toBe(4);
    expect(listRows({ max_rows: 3 }, 3)).toBe(7);
    // Every drawn row fits inside the tile: 56 px rows, 1 px dividers, 66 px of card chrome.
    for (const [height, pixels] of [[2, 336], [3, 512]] as const) {
      const rows = listRows(undefined, height);
      expect(rows * 56 + (rows - 1) + 66).toBeLessThanOrEqual(pixels);
    }
  });

  test("a list without a height follows its Rows setting", () => {
    expect(listRows({ max_rows: 9 })).toBe(9);
    expect(listRows(undefined)).toBe(6);
  });

  test("lists and feeds do not offer the short height, one-line widgets do", () => {
    const definitions = nativeWidgetDefinitions({ apps: [], loading: true } as unknown as NativeWidgetContext);
    const rows = (key: string) => definitions.find((definition) => definition.key === key)?.supportedRows;
    for (const key of ["native:agents", "native:apps", "native:integrations", "native:skills", "native:quick-actions", "native:activity", "native:agent-activity"]) {
      expect(rows(key)).toEqual([2, 3]);
    }
    expect(rows("native:readiness")).toBeUndefined();
    expect(rows("native:workspace-summary")).toBeUndefined();
  });
});
