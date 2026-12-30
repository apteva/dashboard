import { tr } from "../pages/settings/systemText";
import { AgentMark } from "./AgentMark";

export function HelperWelcome() {
  return (
    <div className="flex flex-col items-center gap-4 px-3 py-5">
      <AgentMark icon="robot" size="lg" />
      <h1 className="text-2xl font-semibold text-text">{tr("How can I help?")}</h1>
    </div>
  );
}
