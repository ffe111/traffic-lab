'use strict';

const {spawn} = require('node:child_process');
const path = require('node:path');
const electron = require('electron');
const env = {...process.env};
// Some development shells set this so Electron binaries act as Node CLIs.
delete env.ELECTRON_RUN_AS_NODE;
const args = process.argv.slice(2);
const entries = {'--test-runtime': 'smoke.cjs', '--studio': 'studio.cjs', '--test-studio': 'studio-smoke.cjs', '--docs-screenshots': 'docs-screenshots.cjs'};
const alternate = Object.hasOwn(entries, args[0]) ? entries[args.shift()] : null;
const entry = alternate ? path.join(__dirname, alternate) : path.join(__dirname, '..');
const child = spawn(electron, [entry, ...args], {env, stdio: 'inherit'});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
