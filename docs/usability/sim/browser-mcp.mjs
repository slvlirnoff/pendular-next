#!/usr/bin/env node
/**
 * The actor's one tool, as an MCP server over stdio for `claude -p --strict-mcp-config`.
 * It only forwards to browser-server.mjs for the actor named in SIM_ACTOR: no files, no shell,
 * no other address. Hand-written JSON-RPC (no dependency to install on the machine that runs it).
 */
import { createInterface } from 'node:readline';

const ACTOR = process.env.SIM_ACTOR;
const PORT = process.env.SIM_PORT ?? '8799';
const COMMANDS = ['look', 'menu', 'click', 'type', 'select', 'press', 'scroll', 'back', 'shot', 'mail', ...(process.env.SIM_CAN_BECOME ? ['as'] : [])];

const tool = {
  name: 'browser',
  description:
    'Your browser on the company tool (and your e-mail with "mail"). One action per call. look: the page as a tree; each element has [ref=eN]. ' +
    'menu: the page with the side menu unfolded. click ref. type ref text (replaces the field). select ref option. press key (Enter, Escape, Tab). ' +
    'scroll (text "up" to go up). back. shot: a screenshot (take one just before you send or save). mail: your e-mail inbox.' +
    (process.env.SIM_CAN_BECOME ? ' as: text = an employee id (E-0044): open that person\'s phone app.' : ''),
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: COMMANDS },
      ref: { type: 'string', description: 'e.g. e12, for click, type, select' },
      text: { type: 'string', description: 'what to type, the option to select, the key to press, "up" for scroll, or the employee id for as' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);

async function call({ action, ref, text }) {
  if (!COMMANDS.includes(action)) return `Unknown action ${action}`;
  const body = { actor: ACTOR, cmd: action, ref, text, value: action === 'select' ? text : action === 'scroll' ? text : undefined, key: action === 'press' ? text : undefined };
  const r = await fetch(`http://127.0.0.1:${PORT}/do`, { method: 'POST', body: JSON.stringify(body) });
  return await r.text();
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = m;
  if (id === undefined) return; // notifications
  try {
    if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'sim-browser', version: '1.0.0' } } });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: [tool] } });
    if (method === 'tools/call') {
      const text = await call(params?.arguments ?? {});
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: text.startsWith('Could not do that') } });
    }
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `No method ${method}` } });
  } catch (e) {
    send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `Could not do that: ${e instanceof Error ? e.message : e}` }], isError: true } });
  }
});
