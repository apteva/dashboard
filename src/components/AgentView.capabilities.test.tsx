import { afterEach, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { core, instances, projectSystems, integrations, mcpServers, type AppRow, type MCPServer, type MCPServerConfig } from '../api';
import { AgentAccess, type AccessResource } from './AgentAccess';
import { CapabilitiesManager } from './AgentView';
const originals = {get:projectSystems.get,agents:instances.list,list: mcpServers.list, connections: integrations.connections, config: core.config, mutate: core.mutateMCPServers};
afterEach(() => { cleanup(); projectSystems.get=originals.get; instances.list=originals.agents; mcpServers.list=originals.list; integrations.connections=originals.connections; core.config=originals.config; core.mutateMCPServers=originals.mutate; });
const inventory = [
 {id:1,name:'tasks',source:'app',description:'Tasks',tool_count:3,proxy_config:{name:'tasks',transport:'http',url:'https://example.test/tasks'}},
 {id:2,name:'github-account',source:'local',description:'GitHub',connection_id:9,tool_count:4,proxy_config:{name:'github-account',transport:'http',url:'https://example.test/github'}},
 {id:3,name:'local-search',source:'custom',description:'Local search',tool_count:2,proxy_config:{name:'local-search',transport:'http',url:'https://example.test/search'}},
] as MCPServer[];
const apps = [{install_id:1,name:'tasks',display_name:'Tasks',project_id:'p',version:'1.0',description:'Track work',icon:'/tasks.svg',surfaces:{mcp_tool_count:3}}] as AppRow[];
function setup(initial: MCPServerConfig[] = []) {
 let saved=initial;
 mcpServers.list=mock(async()=>inventory);
 integrations.connections=mock(async()=>[{id:9,app_name:'GitHub',name:'Work account',logo:'/github.svg'}] as any);
 core.config=mock(async()=>({mcp_servers:saved}) as any);
 core.mutateMCPServers=mock(async(_id,ids,action)=> {saved= action==='add' ? [inventory.find(r=>r.id===ids[0])!.proxy_config as MCPServerConfig] : []; return {} as any;});
 function Fixture() {
  const [attached,setAttached]=useState(initial); const [rows,setRows]=useState(inventory);
  const [resource, manage] = useState<AccessResource>();
  return <><div hidden={!!resource}><CapabilitiesManager onManageAccess={manage} instanceId={1103} projectId="p" attached={attached} apps={apps} inventory={rows} onAttachedChange={setAttached} onInventoryChange={setRows}/></div>
    {resource && <AgentAccess resource={resource} projectId="p" agentId={1103} onClose={()=>manage(undefined)}/>}</>;
 }
 render(<Fixture/>);
}
test('shows attached capabilities first and filters the unified catalog',async()=>{
 setup([inventory[0].proxy_config as MCPServerConfig]);
 expect(screen.getAllByRole('checkbox')).toHaveLength(3);
 expect(screen.getByRole('region',{name:'Attached'}).textContent).toContain('Tasks');
 expect(screen.getByRole('region',{name:'Available to add'}).textContent).toContain('GitHub');
 expect(screen.getByRole('checkbox',{name:/Tasks/}).getAttribute('aria-checked')).toBe('true');
 fireEvent.click(screen.getByRole('button',{name:'Integrations 1'}));
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:/GitHub Work account/})).toBeTruthy());
 expect(screen.queryByRole('checkbox',{name:/Tasks/})).toBeNull();
 expect(screen.getByRole('checkbox',{name:/GitHub Work account/}).querySelector('img')?.getAttribute('src')).toBe('/github.svg');
 fireEvent.click(screen.getByRole('button',{name:'MCP servers 1'}));
 expect(screen.getByRole('checkbox',{name:/Local search/})).toBeTruthy();
 expect(screen.queryByRole('checkbox',{name:/GitHub/})).toBeNull();
});
test('project apps and connections open the same system editor without directly attaching tools',async()=>{
 setup();
 await waitFor(()=>expect(screen.getByRole('region',{name:'Available to add'})).toBeTruthy());
 fireEvent.change(screen.getByRole('textbox',{name:'Search capabilities'}),{target:{value:'no match'}});
 expect(screen.queryByRole('checkbox')).toBeNull();
 fireEvent.change(screen.getByRole('textbox',{name:'Search capabilities'}),{target:{value:'Tasks'}});
 const option=screen.getByRole('checkbox',{name:/Tasks/});
 expect(option.textContent).toContain('App · Project · 3 tools');
 projectSystems.get=mock(async()=>{throw new Error('Access unavailable')});
 instances.list=mock(async()=>[]);
 fireEvent.click(option);
 await screen.findByText('Agent access · tasks');
 expect((await screen.findByRole('alert')).textContent).toContain('Access unavailable');
 fireEvent.click(screen.getByText('Done'));
 expect(screen.getByRole('checkbox',{name:/Tasks/}).getAttribute('aria-checked')).toBe('false');
 fireEvent.change(screen.getByRole('textbox',{name:'Search capabilities'}),{target:{value:'GitHub'}});
 fireEvent.click(screen.getByRole('checkbox',{name:/GitHub Work account/}));
 await screen.findByText('Agent access · Work account');
 await waitFor(()=>expect(projectSystems.get).toHaveBeenCalledTimes(2));
 expect(core.mutateMCPServers).not.toHaveBeenCalled();
});
test('custom MCP servers attach and detach through the local API',async()=>{
 setup();
 fireEvent.click(screen.getByRole('checkbox',{name:/Local search/}));
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:/Local search/}).getAttribute('aria-checked')).toBe('true'));
 expect(core.mutateMCPServers).toHaveBeenCalledWith(1103,[3],'add');
 fireEvent.click(screen.getByRole('checkbox',{name:/Local search/}));
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:/Local search/}).getAttribute('aria-checked')).toBe('false'));
 expect(core.mutateMCPServers).toHaveBeenCalledWith(1103,[3],'remove');
});
test('a failed attachment remains unselected and shows the error',async()=>{
 setup();
 core.mutateMCPServers=mock(async()=>{throw new Error('Unable to attach');});
 fireEvent.click(screen.getByRole('button',{name:'MCP servers 1'}));
 fireEvent.click(screen.getByRole('checkbox',{name:/Local search/}));
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('Unable to attach'));
 expect(screen.getByRole('checkbox',{name:/Local search/}).getAttribute('aria-checked')).toBe('false');
});

test('the messaging bridge is never offered as an attached custom server',async()=>{
 setup([{name:'apteva-system'},inventory[0].proxy_config as MCPServerConfig]);
 await screen.findByRole('checkbox',{name:/GitHub Work account/});
 expect(screen.getAllByRole('checkbox')).toHaveLength(3);
 expect(screen.getByText('1 attached')).toBeTruthy();
});
