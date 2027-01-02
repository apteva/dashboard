export const workURL = (project: string, item?: string) =>
  "/work?" + new URLSearchParams({project,...(item ? {item} : {})});
export const chatURL = (project: string, agent: number, trace?: string, conversation?: string) =>
  "/conversations?" + new URLSearchParams({project,agent:String(agent),...(trace ? {trace} : {}),...(conversation ? {conversation} : {})});
