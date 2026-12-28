// A real MCP client that starts the BUILT file, as an agent's program does, and keeps every byte that comes out of it.
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';

export const FILE = fileURLToPath(new URL('../dist/nightreel-mcp.mjs', import.meta.url));

export async function start(env) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [FILE], env, stderr: 'pipe' });
  const seen = { stderr: '', answers: '' };
  transport.stderr?.on('data', (d) => (seen.stderr += d));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(transport);
  return {
    client,
    seen,
    async call(name, args = {}) {
      const r = await client.callTool({ name, arguments: args });
      seen.answers += JSON.stringify(r);
      return { error: r.isError ? r.content[0].text : null, value: r.structuredContent, raw: r };
    },
    close: () => client.close(),
  };
}
