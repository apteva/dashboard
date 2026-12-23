import { projectSystems } from "../api";
import type { System } from "../pages/settings/systemTypes";
import { tr } from "../pages/settings/systemText";

/** Changes the live team in one step, with the checks of the server. */
export async function patchTeam(project: string, change: (doc: System, key: (agent: number) => string) => System) {
  const now = await projectSystems.get(project);
  const key = (agent: number) => {
    const k = Object.keys(now.agent_ids ?? {}).find((k) => now.agent_ids![k] === agent);
    if (!k) throw Error(tr("This agent is not part of the team."));
    return k;
  };
  const input = { document: JSON.stringify(change(now.definition as unknown as System, key)) };
  const plan = await projectSystems.preview(project, input);
  if (plan.problems?.length) throw Error(plan.problems.join(" "));
  if (plan.base !== now.revision) throw Error(tr("This project changed. Try again."));
  if (!plan.can_apply) throw Error(tr("Only a project owner can change this."));
  return projectSystems.apply(project, input, plan);
}
