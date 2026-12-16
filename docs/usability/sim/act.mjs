#!/usr/bin/env node
/** The actor's browser, one command per call: act <actor> look | click <ref> | type <ref> <text> | select <ref> <value> | press <key> | scroll [up] | back | shot | mail */
const [actor, cmd, a1, ...rest] = process.argv.slice(2);
const body = { actor, cmd, ref: a1, text: rest.join(' '), value: cmd === 'select' ? rest.join(' ') : cmd === 'scroll' ? a1 : undefined, key: cmd === 'press' ? a1 : undefined };
const r = await fetch(`http://127.0.0.1:${process.env.SIM_PORT ?? 8799}/do`, { method: 'POST', body: JSON.stringify(body) });
process.stdout.write(await r.text() + '\n');
