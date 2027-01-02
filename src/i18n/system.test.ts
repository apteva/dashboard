import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import es from "./locales/system.es.json";
import fr from "./locales/system.fr.json";

const settings = new URL("../pages/settings/", import.meta.url).pathname;
const files = [
  ...readdirSync(settings).filter((x) => /\.tsx?$/.test(x) && !x.includes(".test.")).map((x) => settings + x),
  ...["components/WorkList.tsx","components/ToolActivity.tsx","components/InteractionTrace.tsx","components/Inbox.tsx","components/ConversationPicker.tsx","components/ConversationBadges.tsx","components/MessageCard.tsx","components/widgets/InboxWidgets.tsx","components/NotificationsTray.tsx","components/NativeHelper.tsx","components/NativeFiles.tsx","components/ScenarioCapture.tsx", "components/AgentChat.tsx", "components/FirstSteps.tsx", "components/OwnerRequest.tsx", "components/widgets/AgentMessageWidget.tsx", "utils/patchTeam.ts"].map(
    (x) => new URL("../" + x, import.meta.url).pathname,
  ),
];
const ownLabels = new Set(["Field", "Amount", "Choices", "AddKey", "Section", "Suggest", "JSONField"]);

/** Every English sentence given to tr(), directly or through a shared field. */
function sentences() {
  const found = new Set<string>();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("systemText") && !file.endsWith("systemText.tsx")) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const literals = (n: ts.Node) => {
      if (ts.isStringLiteral(n)) found.add(n.text);
      else if (ts.isConditionalExpression(n)) (literals(n.whenTrue), literals(n.whenFalse));
    };
    const walk = (n: ts.Node) => {
      if (ts.isCallExpression(n) && n.expression.getText(source) === "tr") literals(n.arguments[0]);
      if (
        ts.isJsxAttribute(n) &&
        n.initializer &&
        ["label", "placeholder", "title", "description"].includes(n.name.getText(source)) &&
        ownLabels.has((n.parent.parent as ts.JsxOpeningElement).tagName.getText(source))
      )
        literals(n.initializer);
      ts.forEachChild(n, walk);
    };
    walk(source);
  }
  // Example values are the same in every language.
  return [...found].filter((x) => /[A-Za-z]{2}/.test(x) && !x.startsWith("{\"") && !["ms", "order_id"].includes(x));
}
const slots = (text: string) => (text.match(/{{\w+}}/g) ?? []).sort().join();

test("every agent system sentence is translated with the same values", () => {
  const all = sentences();
  expect(all.length).toBeGreaterThan(500);
  for (const words of [fr, es] as Record<string, string>[]) {
    expect(all.filter((x) => !words[x])).toEqual([]);
    expect(Object.keys(words).filter((x) => slots(x) !== slots(words[x]))).toEqual([]);
  }
});
