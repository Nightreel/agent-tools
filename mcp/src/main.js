import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer, VERSION } from './server.js';

if (process.argv.includes('--version')) {
  console.log(VERSION);
} else {
  // Standard output belongs to the protocol. Anything a library prints goes to standard error.
  for (const name of ['log', 'info', 'debug', 'warn']) console[name] = (...a) => console.error(...a);
  serveStdio(() => createServer());
}
