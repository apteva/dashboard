import hljs from "highlight.js/lib/core";
import js from "highlight.js/lib/languages/javascript";
import ts from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import go from "highlight.js/lib/languages/go";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import sql from "highlight.js/lib/languages/sql";
import { renderSafeMarkdown } from "./safeMarkdown";

for (const [name, syntax] of Object.entries({javascript:js, typescript:ts, python, go, json, bash, sql})) {
  hljs.registerLanguage(name, syntax);
}

export function chatMarkdown(source: string, preview: boolean) {
  // GFM accepts an unfinished fence. Don't make incomplete URLs or remote
  // content interactive before the reply has actually been delivered.
  const safe = renderSafeMarkdown(source);
  if (!preview && !safe.includes("<pre")) return safe;
  const box = document.createElement("template");
  box.innerHTML = safe;
  if (preview) {
    for (const el of box.content.querySelectorAll("img, video, audio, source, link, input")) el.remove();
    for (const link of box.content.querySelectorAll("a")) link.removeAttribute("href");
  } else {
    for (const code of box.content.querySelectorAll("pre > code")) {
      const language = code.className.match(/\blanguage-([\w-]+)/)?.[1];
      const text = code.textContent || "";
      if (language && hljs.getLanguage(language) && text.length < 32000) {
        code.innerHTML = hljs.highlight(text, {language, ignoreIllegals:true}).value;
      }
    }
  }
  return box.innerHTML;
}
