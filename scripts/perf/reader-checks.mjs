// Own just this Vite server. Do not stop another worktree's server/browser.
import {createServer} from 'vite';
import {spawn} from 'node:child_process';
const server=await createServer({server:{host:'127.0.0.1',port:5196,strictPort:true}});
try {await server.listen();const code=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['scripts/perf/comic-reader-turns.mjs','optimized','chromium','ios'],{stdio:'inherit'});child.on('error',reject);child.on('exit',resolve)});if(code)process.exitCode=code;}finally{await server.close()}
