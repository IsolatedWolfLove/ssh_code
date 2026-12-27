// Run from the repository root with Node 24, Chrome and the built Wails renderer.
// All SSH, file, and user interactions below run against a simulated bridge.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src/renderer/dist');
const profile = await mkdtemp(join(tmpdir(), 'ssh-studio-chrome-'));
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.ttf': 'font/ttf' };
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + '/')) { res.writeHead(403).end(); return; }
  try { const content = await readFile(file); res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.end(content); }
  catch { res.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless', '--disable-gpu','--disable-background-networking','--disable-sync','--disable-component-update', '--no-first-run', '--no-proxy-server', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let socket;
try {
  const endpoint = await new Promise((resolve, reject) => { let log = ''; chrome.stderr.on('data', chunk => { log += chunk; const match = log.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) resolve(match[1]); }); chrome.on('error', reject); chrome.on('exit', code => reject(new Error(`Chrome exited ${code}: ${log}`))); setTimeout(() => reject(new Error('Chrome startup timed out')), 15000).unref(); });
  console.log('Chrome started');
  socket = new WebSocket(endpoint); await once(socket, 'open');
  console.log('DevTools connected');
  let id = 0; const pending = new Map(); const errors = []; const loaded = [];
  socket.addEventListener('message', ({ data }) => { const msg = JSON.parse(data); if (msg.id) { const task = pending.get(msg.id); pending.delete(msg.id); if (msg.error) task?.reject(new Error(JSON.stringify(msg.error))); else task?.resolve(msg.result); } if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails); if (msg.method === 'Network.loadingFailed') console.log('Network error:', msg.params.errorText); if (msg.method === 'Page.loadEventFired') loaded.splice(0).forEach(fn => fn()); });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); socket.send(JSON.stringify({ id: next, method, params, ...(sessionId ? { sessionId } : {}) })); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
  console.log('Page attached');
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__records = [];
    window.__confirmations = [];
    window.confirm = (...args) => {window.__confirmations.push(args); return false};
    window.__openCount = 0;
    window.__open = (id) => window.__emit('connection:state', {state:'connected',connectionId:id,host:id+'.invalid',homeDir:'/tmp',filesystemState:'ready',message:'Connected'});
    const listeners = new Map(); window.__calls = [];
    window.runtime = { EventsOnMultiple(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name).delete(fn); } };
    window.__emit = (name, data) => { for (const fn of listeners.get(name) || []) fn(data); };
    window.go = { app: { App: new Proxy({}, { get(_, name) { return async (...args) => {
      window.__calls.push(name);
      window.__records.push([name,...args]);

      if (name === 'ListTailscaleHosts') return [{id:'test',displayName:'demo',host:'demo.invalid',online:true,active:true,sshUser:'local-user'}];
      if (name === 'ListSavedConnections') return ['host-a','host-b','host-c'].map(id=>({id,displayName:id,host:id+'.invalid',port:22,authMethod:'privateKey',username:'developer',workspacePaths:['/'],tunnels:[],lastConnectedAt:'2026-12-01T00:00:00Z'}));
      if (name === 'Connect') throw new Error('connection intentionally not opened');
      if (name === 'GetSavedConnectionInput') return {host:'lab.invalid', username:'dev', port:22, authMethod:'privateKey', privateKeyPath:'/mock/key', password:''};
      if (name === 'ConnectSaved') {
        if (window.__locked) throw new Error('Private key is encrypted');
        const connectionId='connection-'+(++window.__openCount);
        window.__open(connectionId);
        return {connectionId,filesystemState:'ready',homeDir:'/tmp',savedConnectionId:args[0]};
      }
      if (name === 'DeleteEntry') {
        window.__emit('fileOperation:event',{operationId:args[1].operationId,kind:'delete',status:'failed',sourcePath:args[1].path,targetPath:args[1].path,message:'fixture failure',totalItems:1,skippedItems:0,completedItems:0,retryable:true});
        throw new Error('fixture delete failure');
      }
      if (name === 'Disconnect') { window.__emit('connection:state',{state:'disconnected',message:'Disconnected',filesystemState:'idle',reason:'manual'}); return; }
      if (name === 'SearchInFiles') {
        if (args[1].query === 'pending') return new Promise(() => {});
        return {query:args[1].query,matches:null,truncated:false};
      }
      if (name === 'WriteFileAtomic') {
        if (window.__save === 'fail') throw new Error('Simulated save failure');
        if (window.__save === 'conflict') return {conflict:{path:args[1].path,revision:'new',content:'another editor'}};
        return {path:args[1].path,revision:'saved'};
      }
      if (name === 'GetIdleTransferSnapshot' || name === 'StartAutomaticMediaCache') return {queuedItems:1,queuedPaths:['/run/1.png'],cachedBytes:0,cacheLimitBytes:1000,manualGroups:[{rootPath:'/run',queuedPaths:['/run/1.png'],activePath:''}]};
      if (name === 'ReadDir') return [{kind:'file',name:'demo.txt',path:'/demo.txt'}];
      if (name === 'ReadFile') return {path:args[1],content:'demo text',revision:'original'};
      if (name === 'PickUploadEntries') return ['/local/sample.txt','/local/other.txt'];
      if (name === 'UploadLocalEntries') {
        if (args[1].conflictStrategy === 'ask') window.__emit('fileOperation:event', {
          operationId:args[1].operationId,kind:'upload',status:'running',message:'Checking files…',
          totalItems:0,completedItems:0,skippedItems:0,connectionId:args[0]
        });
        if (args[1].conflictStrategy === 'ask') return {status:'conflict',conflicts:[{path:'/sample.txt',kind:'file'}]};
        window.__emit('fileOperation:event', {operationId:args[1].operationId,kind:'upload',status:'failed',sourcePath:'/local/sample.txt',targetPath:'/',message:'fixture failure',totalItems:2,skippedItems:1,completedItems:0,retryable:true});
        throw new Error('fixture network failure');
      }

      if (name === 'ListTunnels') return [];
      if (name === 'GetRemoteShellSupport') return { kind: 'none', sessions: [] };
      if (name === 'CreateTerminal') return { terminalId: 'terminal-' + window.__calls.filter(m => m==='CreateTerminal').length };
      if (name === 'PickPrivateKeyPath') return '/mock/test-key';
      if (name === 'GetTransferCapabilities') return { localRsync: false, remoteRsync: false };
      return undefined;
    }; } }) } };
  ` });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const health = await fetch(url); if (!health.ok) throw new Error('Renderer assets missing; run npm run build:wails-frontend first');
  const load = new Promise(resolve => loaded.push(resolve));
  const navigation = await call('Page.navigate', { url }); if (navigation.errorText) throw new Error(navigation.errorText); await Promise.race([load, new Promise((_, reject) => setTimeout(() => reject(new Error('Page load timeout')), 12000).unref())]);
  console.log('Page loaded');
  const evaluate = async expression => { const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  await evaluate('new Promise(resolve => setTimeout(resolve, 800))');
  const initial = await evaluate('document.querySelector("#root")?.innerText ?? JSON.stringify({url:location.href,text:document.body.innerText})');
  if (!initial.toLowerCase().includes('ssh studio') || initial.length < 100) throw new Error('Initial renderer did not mount: '+initial);

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function check(expression, description) {
    for (let i = 0; i < 100; i++) {
      if (errors.length) throw new Error(JSON.stringify(errors));
      if (await evaluate(expression)) return;
      await wait(100);
    }
    throw new Error(description + ' - ' + await evaluate('document.body.innerText.slice(0, 900)'));
  }
  const find = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  async function click(selector) {
    await check(find(selector) + ' && !' + find(selector) + '.disabled', 'Cannot click ' + selector);
    await evaluate(find(selector) + '.click()');
    await wait(70);
  }
  async function button(label) {
    const node = "Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === " + JSON.stringify(label) + ")";
    await check('!!' + node, 'Missing button ' + label);
    await evaluate(node + '.click()');
    await wait(70);
  }
  async function disconnect() {
    await evaluate("document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))");
    await wait(80);
    await button('File');
    await button('Disconnect');
    await check("!!document.querySelector('.launch-screen')", 'Disconnect failed');
  }
  async function connect(index) {
    await evaluate("document.querySelectorAll('.saved-connection-button')[" + index + "].click()");
    await check("!!document.querySelector('.tree-row')", 'Remote file tree not ready');
  }

  const resize = (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const shortcut = async (key, code, modifiers = 0) => {
    const windowsVirtualKeyCode = {Escape: 27, F2: 113, ArrowDown: 40, Backquote: 192}[code] ?? key.toUpperCase().charCodeAt(0);
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode });
    await wait(100);
  };
  await resize(860, 600);
  await check("document.querySelector('.connect-submit').getBoundingClientRect().bottom <= innerHeight", 'Connect button below window');
  await click('.connect-submit');
  await check("document.activeElement.id==='ssh-host' && !window.__calls.includes('Connect')", 'Invalid form did not reveal the missing host');
  await evaluate(`const data=new DataTransfer();data.setData('text/plain','ssh dev@lab.invalid -p 2222');
    document.querySelector('#ssh-host').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))`);
  await check("document.querySelector('#ssh-host').value==='lab.invalid' && document.querySelector('input[type=number]').value==='2222' && document.querySelector('input[autocomplete=username]').value==='dev'", 'Pasted SSH address not filled');
  await button('SSH key');
  await button('Browse');
  await check("document.querySelector('[aria-label=\"Private key\"]').value==='/mock/test-key'", 'Private key picker did not fill path');
  await button('Reset');
  await shortcut('f', 'KeyF', 2);
  await call('Input.insertText', {text:'host-c'});
  await check("document.querySelectorAll('.saved-connection-button').length===1 && document.querySelector('.saved-connection-button').innerText.includes('host-c')", 'Saved host filter');
  await shortcut('Escape','Escape');
  await check("document.querySelectorAll('.saved-connection-button').length===3", 'Clear host filter');
  await evaluate('window.__locked = true');
  await click('.saved-connection-button');
  await check("document.activeElement.matches('dialog input[type=password]')", 'Private key passphrase not masked or focused');
  await shortcut('Escape', 'Escape');
  await check("!document.querySelector('dialog')", 'Escape left a dialog open');
  await evaluate('window.__locked = false');
  await button('Reset');
  await button('Tailscale');
  await click('.connect-submit');
  await check("!window.__calls.includes('Connect')", 'Empty Tailscale form accepted');
  await click('.saved-connection-button');
  await check("window.__records.some(([method, input]) => method === 'Connect' && input.username === 'local-user' && input.host === 'demo.invalid')", 'Incorrect Tailscale SSH user');
  await click('.auth-choice-button');
  await connect(0);
  for (const name of ['ListSavedConnections', 'GetIdleTransferSnapshot', 'StartHostMetrics']) {
    await check('window.__calls.includes(' + JSON.stringify(name) + ')', 'Missing connected lifecycle call ' + name);
  }
  await shortcut('b', 'KeyB', 2);
  await check("document.querySelector('.sidebar').inert", 'Explorer did not hide');
  await shortcut('b', 'KeyB', 2);
  await check("!document.querySelector('.sidebar').inert", 'Explorer did not return');
  await click('.terminal-empty-button');
  await check("!!document.querySelector('.xterm textarea')", 'Terminal did not open');
  await click('[title="Maximize terminal"]');
  await check("document.querySelector('.editor-panel').closest('.panel-contents').inert", 'Terminal did not maximize');
  await click('[title="Restore editor"]');
  await click('[title="Hide terminal"]');
  await check("document.querySelector('.terminal-panel').closest('.panel-contents').inert", 'Terminal did not hide');
  await shortcut(String.fromCharCode(96), 'Backquote', 2);
  await check("!document.querySelector('.terminal-panel').closest('.panel-contents').inert && window.__calls.filter(x=>x==='CreateTerminal').length===1 && !window.__calls.includes('CloseTerminal')", 'Terminal did not retain its session');
  await click('[title="Split Terminal"]');
  await check("document.querySelectorAll('.xterm textarea').length===2", 'Terminal split failed');
  await click('[title="Filter visible files by name"]');
  await call('Input.insertText', {text: 'not-found'});
  await check("!document.querySelector('.tree-row') && document.body.innerText.includes('No matching files')", 'Filename filter failed');
  await shortcut('Escape', 'Escape');
  await check("!!document.querySelector('.tree-row')", 'Esc did not restore files');
  await click('.explorer-actions button');
  await check("document.querySelector('.dialog-field input')?.value==='untitled.txt'", 'New file action did not open');
  await button('Cancel');
  await shortcut('O', 'KeyO', 10);
  await check("!!document.querySelector('.folder-picker-selection input')", 'Open by path shortcut failed');
  await call('Input.insertText', {text: '/mock/folder'});
  await button('Go');
  await check("window.__records.some(([m,id,path]) => m==='ReadDir' && path==='/mock/folder')", 'Folder path input ignored');
  await button('Cancel');
  await evaluate("document.querySelector('.tree-scroll').focus()");
  await shortcut('ArrowDown', 'ArrowDown');
  await check("document.querySelector('.tree-row-selected')?.textContent==='demo.txt'", 'File keyboard selection failed');
  await shortcut('F2','F2');
  await check("document.querySelector('.dialog-field input')?.value==='demo.txt'", 'F2 rename failed');
  await button('Cancel');
  await click('.entry-menu');
  await check("!!document.querySelector('.tree-context-menu')", 'Actions menu failed');
  await shortcut('Escape','Escape');
  await check("!document.querySelector('.tree-context-menu')", 'Actions menu did not close');
  await evaluate("document.querySelector('.tree-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:850,clientY:590}))");
  await check("document.querySelector('.tree-context-menu')?.getBoundingClientRect().bottom <= innerHeight && document.querySelector('.tree-context-menu').getBoundingClientRect().right <= innerWidth", 'Actions menu escaped window');
  await button('Copy Path');
  await check("window.__records.some(([m,path]) => m==='WriteClipboardText' && path==='/demo.txt')", 'Did not copy file path');
  await resize(1280, 800);
  await click('.statusbar-queue-button');
  await check("!!document.querySelector('.download-queue-group')", 'No idle downloads');
  await click('.statusbar-queue-button');
  await button('Search');
  await check("document.activeElement.matches('.search-input')", 'Search did not open');
  await call('Input.insertText', {text: 'absent'});
  await click('.search-run-button');
  await check("document.querySelector('.status-text')?.textContent.includes('Found 0 matches')", 'Empty search failed');
  await click('[aria-label="Close search"]');

  await button('Search');
  await check("document.activeElement.matches('.search-input')", 'Search did not reopen');
  await call('Input.insertText', {text: 'pending'});
  await click('.search-run-button');
  await click('[aria-label="Close search"]');
  await check("window.__records.some(([method,id]) => method === 'CancelFileOperation' && id === window.__records.filter(([m]) => m === 'SearchInFiles').at(-1)[2].operationId)", 'Search not canceled');

  await click('.tree-row');
  await check("!!document.querySelector('.monaco-editor textarea')", 'Editor did not load');
  await wait(300);
  await evaluate("document.querySelector('.monaco-editor textarea').focus()");
  await call('Input.insertText', {text:'unsaved'});
  await check("!!document.querySelector('.tab-status-dirty')", 'Missing edit');
  await click('.tab-icon-button[title="Close"]');
  await check("!!document.querySelector('#unsaved-title')", 'Dirty tab closed without confirmation');
  await wait(1000);
  await check("!window.__calls.includes('WriteFileAtomic')", 'Saved while awaiting explicit choice');
  await evaluate("window.__save = 'fail'");
  await button('Save');
  await check("!!document.querySelector('.tab-status-dirty') && document.body.innerText.includes('Simulated save failure')", 'Failed save lost edits');
  await evaluate("window.__emit('window:close-request', true)");
  await button('Cancel');
  await check("!window.__calls.includes('ConfirmWindowClose')", 'Canceled close quit the application');
  await evaluate("window.__save = 'conflict'");
  await click('.tab-icon-button[title="Save"]');
  await check("!!document.querySelector('.monaco-diff-editor')", 'No revision comparison');
  await evaluate("window.__save = 'ok'");
  await button('Overwrite remote');
  await check("!document.querySelector('.tab-status-dirty') && window.__records.filter(([m]) => m==='WriteFileAtomic').map(c=>c[2].expectedRevision).join(',')==='original,original,new'", 'Revision guard failed');
  await evaluate("document.querySelector('.monaco-editor textarea').focus()");
  await call('Input.insertText', {text: 'close with save'});
  await check("!!document.querySelector('.tab-status-dirty')", 'Did not recognize new edits');
  await click('.tab-icon-button[title="Close"]');
  await button('Save');
  await check("!document.querySelector('.tab-item') && window.__records.filter(([m])=>m==='WriteFileAtomic').at(-1)[2].expectedRevision === 'saved'", 'Save before close failed');

  await button('File');
  await button('Upload Here…');
  await button('Skip Existing');
  await button('Retry');
  await check("window.__records.filter(([m])=>m==='UploadLocalEntries').map(c=>c[2].conflictStrategy).join(',')==='ask,skip,skip'", 'Retry changed conflict strategy');
  await disconnect();
  await connect(1);
  await evaluate(`window.__emit('fileOperation:event', {
    operationId: window.__records.filter(([m]) => m === 'UploadLocalEntries').at(-1)[2].operationId,
    kind:'upload', status:'failed', retryable:true
  })`);
  await wait(100);
  await check("!document.body.innerText.includes('Retry')", 'Upload retry persisted on a new host');
  await evaluate(`window.confirm = (...args) => { window.__confirmations.push(args); return true };
    document.querySelector('.tree-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:80,clientY:150}))`);
  await button('Delete');
  await button('Retry');
  await check("window.__confirmations.length === 2 && window.__confirmations.every(([msg])=>msg.includes('/demo.txt') && msg.includes('connection-2'))", 'Missing delete retry confirmation');
  await disconnect();
  await connect(2);
  await check("!document.body.innerText.includes('Retry') && window.__records.filter(([m])=>m==='DeleteEntry').every(c=>c[1]==='connection-2')", 'Delete retry persisted on a new host');
  if (errors.length) throw new Error(JSON.stringify(errors));
  console.log('Renderer smoke passed with connection, layout, explorer, terminal, search, queue, editor and retry checks.');
  await send('Browser.close');
} finally {
  socket?.close(); chrome.kill(); server.close();
  // Chrome may need a moment to finish releasing its temporary profile.
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
