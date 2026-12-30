'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const {
  registerHandle,
  validateSafePath,
  resolveWithin,
  escapeHtml,
  serializeForScript,
} = require('./lib/security.cjs');

function detectProjectType(folderPath) {
  const checks = [
    { files: ['pubspec.yaml'], type: 'flutter', label: 'Flutter / Dart', icon: '💙', color: '#02569B',
      commands: [
        { label: 'Run in iPhone Simulator (Hot Reload)', cmd: '__OPEN_SIMULATOR__' },
        { label: 'See Application (Windows Desktop)', cmd: 'flutter run -d windows' },
        { label: 'See Application (Web Browser)', cmd: 'flutter run -d chrome || flutter run -d edge' },
        { label: 'Build APK', cmd: 'flutter build apk' },
        { label: 'Clean Project', cmd: 'flutter clean' },
      ]},
    { files: ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'], type: 'android', label: 'Android (Gradle)', icon: '🤖', color: '#3DDC84',
      commands: [
        { label: 'Build APK (Debug)', cmd: process.platform === 'win32' ? 'gradlew.bat assembleDebug' : './gradlew assembleDebug' },
        { label: 'Install on Device', cmd: process.platform === 'win32' ? 'gradlew.bat installDebug' : './gradlew installDebug' },
        { label: 'Clean Project', cmd: process.platform === 'win32' ? 'gradlew.bat clean' : './gradlew clean' },
      ]},
    { files: ['package.json'], type: 'node', label: 'Node.js / Web', icon: '⬡', color: '#68A063',
      commands: [
        { label: 'Install Dependencies', cmd: 'npm install' },
        { label: 'Dev Server', cmd: 'npm run dev' },
        { label: 'Build', cmd: 'npm run build' },
      ]},
    { files: ['requirements.txt', 'setup.py', 'pyproject.toml'], type: 'python', label: 'Python', icon: '🐍', color: '#3776AB',
      commands: [
        { label: 'Run main.py', cmd: 'python main.py' },
        { label: 'Install Requirements', cmd: 'pip install -r requirements.txt' },
      ]},
    { files: ['Cargo.toml'], type: 'rust', label: 'Rust', icon: '🦀', color: '#DEA584',
      commands: [
        { label: 'Build', cmd: 'cargo build' },
        { label: 'Run', cmd: 'cargo run' },
      ]},
    { files: ['go.mod'], type: 'go', label: 'Go', icon: '🐹', color: '#00ADD8',
      commands: [
        { label: 'Run', cmd: 'go run .' },
        { label: 'Build', cmd: 'go build' },
      ]},
  ];

  for (const check of checks) {
    for (const file of check.files) {
      // Check both root and common subdirectories
      if (fs.existsSync(path.join(folderPath, file))) {
        return { type: check.type, label: check.label, icon: check.icon, color: check.color, commands: check.commands };
      }
      // Check one level deep for monorepos
      try {
        const items = fs.readdirSync(folderPath, { withFileTypes: true });
        for (const item of items) {
          if (item.isDirectory() && !item.name.startsWith('.') && item.name !== 'node_modules') {
            if (fs.existsSync(path.join(folderPath, item.name, file))) {
              return { type: check.type, label: check.label, icon: check.icon, color: check.color, commands: check.commands, subdir: item.name };
            }
          }
        }
      } catch (e) { /* ignore */ }
    }
  }

  // Check for any HTML files as fallback
  try {
    const files = fs.readdirSync(folderPath);
    if (files.some(f => f.toLowerCase().endsWith('.html'))) {
      return { type: 'static', label: 'Static HTML', icon: '🌐', color: '#E44D26', commands: [] };
    }
  } catch (e) { /* ignore */ }

  return { type: 'unknown', label: 'Unknown Project', icon: '📁', color: '#9999b0', commands: [] };
}

  let simulatorServer = null;
  function startSimulatorStaticServer(webDir, port) {
    const fs = require('fs');
    const http = require('http');
    if (simulatorServer) { try { simulatorServer.close(); } catch(e) {} }
    simulatorServer = http.createServer((req2, res2) => {
      const url = require('url');
      let reqPath = url.parse(req2.url).pathname;
      if (reqPath === '/') reqPath = '/index.html';
      const filePath = resolveWithin(webDir, reqPath);
      if (!filePath) { res2.writeHead(403); res2.end('Forbidden'); return; }
      const extname = path.extname(filePath).toLowerCase();
      const mimeTypes = {
        '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
        '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
        '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
        '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
        '.wasm': 'application/wasm',
      };
      const corsHeaders = { 
        'Access-Control-Allow-Methods': 'GET',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0'
      };
      if (req2.method === 'OPTIONS') { res2.writeHead(204, corsHeaders); res2.end(); return; }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          // SPA fallback: serve index.html for unknown paths
          fs.readFile(path.join(webDir, 'index.html'), (err2, data2) => {
            if (err2) { res2.writeHead(404, corsHeaders); res2.end('Not Found'); return; }
            res2.writeHead(200, { 'Content-Type': 'text/html', ...corsHeaders });
            res2.end(data2);
          });
          return;
        }
        res2.writeHead(200, { 'Content-Type': mimeTypes[extname] || 'application/octet-stream', ...corsHeaders });
        if (reqPath === '/flutter_bootstrap.js') {
          let jsStr = data.toString();
          jsStr = jsStr.replace('_flutter.loader.load({', '_flutter.loader.load({\n  config: { renderer: "canvaskit" },');
          res2.end(jsStr);
        } else if (reqPath === '/index.html') {
          let html = data.toString();
          // Inject cache-buster to prevent webview from loading broken cached versions
          html = html.replace('"flutter_bootstrap.js"', `"flutter_bootstrap.js?t=${Date.now()}"`);
          // Also inject legacy window variable just in case
          html = html.replace('<head>', '<head>\n  <script>window.flutterWebRenderer = "canvaskit";</script>');
          res2.end(html);
        } else {
          res2.end(data);
        }
      });
    });
    simulatorServer.listen(port, '127.0.0.1', () => {
      if (global.simulatorOutput) global.simulatorOutput.push({ type: 'stdout', text: 'App ready on http://127.0.0.1:' + port });
    });
    simulatorServer.on('error', (e) => {
      if (e.code === 'EADDRINUSE') {
        // Port already in use, just mark as ready
        if (global.simulatorOutput) global.simulatorOutput.push({ type: 'stdout', text: 'Port ' + port + ' already serving.' });
      }
    });
  }

  function generateSmartDashboard(folderPath, projectInfo, autorun = false, simulator = false) {
  const folderName = path.basename(folderPath);
  // Escaped copies for safe HTML interpolation (folder names come from disk).
  const folderNameHtml = escapeHtml(folderName);
  const folderPathHtml = escapeHtml(folderPath.replace(/\\/g, '/'));
  const apiTokenJs = serializeForScript(apiToken);
  // If project is inside a subdirectory (monorepo), use that as the actual root
  const actualProjectPath = projectInfo && projectInfo.subdir ? path.join(folderPath, projectInfo.subdir) : folderPath;

  if (simulator) {
    // Read the app's real icon for the home screen (base64 embedded)
    const fs2 = require('fs');
    const iconCandidates = [
      // Custom project logos first (highest priority)
      path.join(actualProjectPath, 'LOCAL_SHARE_LOGO.PNG'),
      path.join(actualProjectPath, 'assets', 'icon.png'),
      path.join(actualProjectPath, 'assets', 'logo.png'),
      path.join(actualProjectPath, 'assets', 'app_icon.png'),
      // Android icons (usually customized by developers)
      path.join(actualProjectPath, 'android', 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi', 'ic_launcher.png'),
      path.join(actualProjectPath, 'android', 'app', 'src', 'main', 'res', 'mipmap-xxhdpi', 'ic_launcher.png'),
      // iOS icon
      path.join(actualProjectPath, 'ios', 'Runner', 'Assets.xcassets', 'AppIcon.appiconset', 'Icon-App-1024x1024@1x.png'),
      // Web icons (often still defaults, check size)
      path.join(actualProjectPath, 'web', 'icons', 'Icon-512.png'),
      path.join(actualProjectPath, 'web', 'icons', 'Icon-192.png'),
      path.join(actualProjectPath, 'web', 'icons', 'Icon-maskable-192.png'),
      path.join(actualProjectPath, 'web', 'favicon.png'),
    ];
    let appIconBase64 = '';
    const _FLUTTER_DEFAULT_SIZES = [5292, 917, 8252]; // known default icon sizes
    for (const ic of iconCandidates) {
      try {
        if (fs2.existsSync(ic)) {
          const stat = fs2.statSync(ic);
          // Skip tiny files that are likely Flutter defaults (< 6KB for 192px icons)
          if (stat.size < 6000 && ic.includes('web')) continue;
          const buf = fs2.readFileSync(ic);
          appIconBase64 = 'data:image/png;base64,' + buf.toString('base64');
          break;
        }
      } catch(e) {}
    }
    const iconImgTag = appIconBase64
      ? '<img src="' + appIconBase64 + '" style="width:100%;height:100%;object-fit:cover;position:absolute;top:0;left:0;z-index:2;" />'
      : '<span style="font-size:28px;">' + (projectInfo.icon || '') + '</span>';
    const iconSmallTag = appIconBase64
      ? '<img src="' + appIconBase64 + '" style="width:100%;height:100%;object-fit:cover;" />'
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>iPhone Simulator</title>
  <style>
    body {
      margin: 0; padding: 0; overflow: hidden;
      background: linear-gradient(145deg, #1a0533 0%, #2d1b69 25%, #e91e8c 50%, #ff9a56 70%, #00d4aa 100%);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      height: 100vh; display: flex; flex-direction: column; user-select: none;
    }
    .status-bar { height: 44px; }
    .app-grid {
      display: grid; grid-template-columns: repeat(4, 1fr);
      gap: 18px; padding: 20px 24px;
    }
    .app-icon-wrapper {
      display: flex; flex-direction: column; align-items: center; gap: 5px;
      cursor: pointer; transition: transform 0.1s;
    }
    .app-icon-wrapper:active { transform: scale(0.9); }
    .app-icon {
      width: 60px; height: 60px; background: #fff; border-radius: 14px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.3);
      display: flex; align-items: center; justify-content: center;
      position: relative; overflow: hidden;
    }
    .app-name {
      color: #fff; font-size: 11px; font-weight: 500;
      text-shadow: 0 1px 3px rgba(0,0,0,0.8);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      max-width: 68px; text-align: center;
    }
    /* Build progress overlay - iOS style bottom sheet */
    .build-overlay {
      display: none; position: fixed; bottom: 0; left: 0; right: 0;
      background: rgba(0,0,0,0.85); backdrop-filter: blur(20px);
      padding: 14px 18px 18px; z-index: 100;
      border-radius: 16px 16px 0 0;
      flex-direction: column; gap: 8px;
    }
    .build-header { display: flex; align-items: center; gap: 10px; }
    .build-app-icon {
      width: 36px; height: 36px; border-radius: 8px; overflow: hidden;
      background: #333; flex-shrink: 0;
    }
    .build-app-icon img { width: 100%; height: 100%; object-fit: cover; }
    .build-title { color: #fff; font-size: 13px; font-weight: 600; }
    .build-status { color: #888; font-size: 11px; margin-top: 1px; }
    .progress-track {
      width: 100%; height: 4px; background: rgba(255,255,255,0.1);
      border-radius: 4px; overflow: hidden; margin-top: 4px;
    }
    .progress-bar {
      height: 100%; width: 0%; border-radius: 4px;
      background: linear-gradient(90deg, #34C759, #30D158);
      transition: width 0.5s ease;
    }
    .progress-bar.error { background: #ff3b30; }
  </style>
</head>
<body>
  <div class="status-bar"></div>
  <div class="app-grid">
    <div class="app-icon-wrapper" onclick="startApp()">
      <div class="app-icon">
        ${iconImgTag}
      </div>
      <div class="app-name">${folderNameHtml}</div>
    </div>
  </div>

  <!-- Build progress overlay -->
  <div class="build-overlay" id="buildOverlay">
    <div class="build-header">
      <div class="build-app-icon">${iconSmallTag}</div>
      <div>
        <div class="build-title">${folderNameHtml}</div>
        <div class="build-status" id="buildStatus">Preparing...</div>
      </div>
    </div>
    <div class="progress-track">
      <div class="progress-bar" id="progressBar"></div>
    </div>
  </div>

  <script>
    const API_TOKEN = ${apiTokenJs};
    let isCompiling = false;
    const stages = [
      { match: 'Found cached build', pct: 95 },
      { match: 'Serving instantly', pct: 98 },
      { match: 'Resolving dependencies', pct: 10 },
      { match: 'Got dependencies', pct: 20 },
      { match: 'Compiling', pct: 35 },
      { match: 'lib/main.dart', pct: 50 },
      { match: 'Compiled', pct: 75 },
      { match: 'Build successful', pct: 90 },
      { match: 'App ready', pct: 100 },
    ];

    function updateProgress(text) {
      const statusEl = document.getElementById('buildStatus');
      const barEl = document.getElementById('progressBar');
      const cur = parseFloat(barEl.style.width) || 0;
      for (const s of stages) {
        if (text.includes(s.match) && s.pct > cur) {
          barEl.style.width = s.pct + '%';
        }
      }
      // Gentle auto-increment
      const cur2 = parseFloat(barEl.style.width) || 0;
      if (cur2 < 85 && cur2 > 0) {
        barEl.style.width = Math.min(cur2 + 0.3, 85) + '%';
      }
      if (text.trim()) {
        statusEl.textContent = text.length > 45 ? text.substring(0, 45) + '...' : text;
      }
    }

    function startApp() {
      if (isCompiling) return;
      isCompiling = true;
      document.getElementById('buildOverlay').style.display = 'flex';
      document.getElementById('progressBar').style.width = '2%';

      let cmd = 'npm run dev';
      if ('${projectInfo.type}' === 'flutter') {
        cmd = 'flutter build web';
      }

      fetch('/__api/simulator-run?token=' + encodeURIComponent(API_TOKEN), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: cmd })
      }).catch(e => console.error(e));

      const evtSource = new EventSource('/__api/simulator-output?token=' + encodeURIComponent(API_TOKEN));
      evtSource.onmessage = (e) => {
        const data = JSON.parse(e.data);
        if (data.type === 'stdout' || data.type === 'stderr') {
          updateProgress(data.text);
        } else if (data.type === 'exit' && data.code !== 0) {
          document.getElementById('progressBar').classList.add('error');
          document.getElementById('progressBar').style.width = '100%';
          document.getElementById('buildStatus').textContent = 'Build Failed (Code ' + data.code + ')';
          clearTimeout(checkReady);
          evtSource.close();
          isCompiling = false;
        }
      };

      const port = '${projectInfo.type}' === 'flutter' ? '8442' : '3000';
      let checkReady;
      const poll = async () => {
        if (!isCompiling) return;
        try {
          const controller = new AbortController();
          const tid = setTimeout(() => controller.abort(), 2000);
          const res = await fetch('http://127.0.0.1:' + port, { signal: controller.signal });
          clearTimeout(tid);
          if (res.ok || res.status === 200 || res.status === 404) {
            document.getElementById('progressBar').style.width = '100%';
            document.getElementById('buildStatus').textContent = 'Opening...';
            evtSource.close();
            setTimeout(() => { window.location.href = 'http://127.0.0.1:' + port; }, 400);
            return;
          }
        } catch(e) {}
        checkReady = setTimeout(poll, 1500);
      };
      poll();
    }
  </script>
</body>
</html>`;
  }
  const commandButtons = projectInfo.commands.map((cmd, i) => `
    <button onclick="runCmd('${cmd.cmd.replace(/'/g, "\\'")}')" class="cmd-btn" id="cmd-${i}">
      <span class="cmd-icon">▶</span>
      <div class="cmd-info">
        <span class="cmd-label">${cmd.label}</span>
        <code class="cmd-text">${cmd.cmd}</code>
      </div>
    </button>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Run Studio — ${folderNameHtml}</title>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
          ::-webkit-scrollbar { width: 4px; }
      ::-webkit-scrollbar-thumb { background: rgba(212,175,55,0.3); border-radius: 4px; }
      body {
        overflow: hidden;
        margin: 0;
        background: #0d0e12;
        color: #c8c8d4;
        font-family: 'Outfit', sans-serif;
        height: 100vh;
        display: flex;
        flex-direction: column;
      }
    .header {
      padding: 32px 28px 20px;
      border-bottom: 1px solid rgba(212,175,55,0.1);
    }
    .project-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 14px;
      border-radius: 20px;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      background: ${projectInfo.color}15;
      color: ${projectInfo.color};
      border: 1px solid ${projectInfo.color}30;
      margin-bottom: 14px;
    }
    .project-name {
      font-size: 22px;
      font-weight: 700;
      color: #e8e8f0;
      margin-bottom: 4px;
    }
    .project-path {
      font-size: 11px;
      color: #5a5a70;
      font-family: 'JetBrains Mono', monospace;
      word-break: break-all;
    }
    .commands-section {
      padding: 20px 28px;
    }
    .section-title {
      font-size: 11px;
      font-weight: 600;
      color: #6b6b80;
      text-transform: uppercase;
      letter-spacing: 0.12em;
      margin-bottom: 12px;
    }
    .cmd-btn {
      display: flex;
      align-items: center;
      gap: 12px;
      width: 100%;
      padding: 12px 16px;
      margin-bottom: 8px;
      background: rgba(255,255,255,0.03);
      border: 1px solid rgba(255,255,255,0.06);
      border-radius: 8px;
      cursor: pointer;
      transition: all 0.2s ease;
      text-align: left;
      color: #c8c8d4;
      font-family: 'Outfit', sans-serif;
    }
    .cmd-btn:hover {
      background: ${projectInfo.color}12;
      border-color: ${projectInfo.color}40;
      transform: translateY(-1px);
    }
    .cmd-btn:active { transform: translateY(0); }
    .cmd-btn.running {
      border-color: ${projectInfo.color}60;
      background: ${projectInfo.color}10;
    }
    .cmd-icon {
      font-size: 16px;
      color: ${projectInfo.color};
      width: 24px;
      text-align: center;
      flex-shrink: 0;
    }
    .cmd-info { display: flex; flex-direction: column; gap: 2px; }
    .cmd-label { font-size: 13px; font-weight: 500; }
    .cmd-text {
      font-size: 11px;
      color: #5a5a70;
      font-family: 'JetBrains Mono', monospace;
    }
    .output-section {
      flex: 1;
      padding: 0 28px 20px;
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .output-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
    }
    .output-box {
      flex: 1;
      background: #090a0d;
      border: 1px solid rgba(255,255,255,0.06);
      border-radius: 8px;
      padding: 12px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 12px;
      line-height: 1.6;
      overflow-y: auto;
      color: #7a7a90;
      min-height: 120px;
    }
    .output-box .line { white-space: pre-wrap; word-break: break-all; }
    .output-box .line.error { color: #f48771; }
    .output-box .line.success { color: #4ec9b0; }
    .output-box .line.info { color: #569cd6; }
    .status-dot {
      width: 8px; height: 8px; border-radius: 50%;
      display: inline-block; margin-right: 6px;
    }
    .status-dot.idle { background: #6b6b80; }
    .status-dot.running { background: ${projectInfo.color}; animation: pulse 1.5s infinite; }
    .status-dot.done { background: #4ec9b0; }
    .status-dot.error { background: #f48771; }
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.4; }
    }
    .clear-btn {
      background: none;
      border: 1px solid rgba(255,255,255,0.08);
      color: #6b6b80;
      font-size: 11px;
      padding: 3px 10px;
      border-radius: 4px;
      cursor: pointer;
      font-family: 'Outfit', sans-serif;
    }
    .clear-btn:hover { color: #c8c8d4; border-color: rgba(255,255,255,0.15); }
    .empty-state {
      text-align: center;
      padding: 40px 20px;
      color: #4a4a60;
    }
    .empty-state svg { margin-bottom: 12px; opacity: 0.4; }
    .stop-btn {
      background: #f4877120;
      border: 1px solid #f4877140;
      color: #f48771;
      font-size: 11px;
      padding: 3px 10px;
      border-radius: 4px;
      cursor: pointer;
      font-family: 'Outfit', sans-serif;
      margin-left: 6px;
    }
    .stop-btn:hover { background: #f4877130; }
  </style>
</head>
<body>
  <div class="header">
    <div class="project-badge">
      <span>${projectInfo.icon}</span>
      <span>${projectInfo.label}</span>
    </div>
    <div class="project-name">${folderNameHtml}</div>
    <div class="project-path">${folderPathHtml}</div>
  </div>

  <div class="commands-section">
    <div class="section-title">Build & Run Commands</div>
    ${commandButtons}
  </div>

  <div class="output-section">
    <div class="output-header">
      <div class="section-title" style="margin-bottom:0">
        <span class="status-dot idle" id="statusDot"></span>
        <span id="statusText">Output</span>
      </div>
      <div>
        <button class="stop-btn" id="stopBtn" style="display:none" onclick="stopCmd()">■ Stop</button>
        <button class="clear-btn" onclick="clearOutput()">Clear</button>
      </div>
    </div>
    <div class="output-box" id="output">
      <div class="empty-state">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>
        <div style="font-size:13px">Click a command above to start</div>
      </div>
    </div>
  </div>

  <script>
    const API_TOKEN = ${apiTokenJs};
    const output = document.getElementById('output');
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');
    const stopBtn = document.getElementById('stopBtn');
    let evtSource = null;
    let isRunning = false;

    function addLine(text, type) {
      if (output.querySelector('.empty-state')) output.innerHTML = '';
      const div = document.createElement('div');
      div.className = 'line' + (type ? ' ' + type : '');
      div.textContent = text;
      output.appendChild(div);
      output.scrollTop = output.scrollHeight;
    }

    function setStatus(status, text) {
      statusDot.className = 'status-dot ' + status;
      statusText.textContent = text || 'Output';
      stopBtn.style.display = status === 'running' ? 'inline-block' : 'none';
      isRunning = status === 'running';
    }

    function clearOutput() {
      output.innerHTML = '<div class="empty-state"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg><div style="font-size:13px">Click a command above to start</div></div>';
      setStatus('idle', 'Output');
    }

    function stopCmd() {
      fetch('/__api/stop?token=' + encodeURIComponent(API_TOKEN), { method: 'POST' });
      setStatus('idle', 'Stopped');
      addLine('\\n--- Process stopped ---', 'info');
    }

    function runCmd(cmd) {
      if (isRunning) {
        if (!confirm('A process is already running. Stop it and run this command?')) return;
        fetch('/__api/stop?token=' + encodeURIComponent(API_TOKEN), { method: 'POST' });
      }
      if (evtSource) { evtSource.close(); evtSource = null; }

      output.innerHTML = '';
      addLine('$ ' + cmd, 'info');
      addLine('', '');
      setStatus('running', 'Running: ' + cmd);

      fetch('/__api/run?token=' + encodeURIComponent(API_TOKEN), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd })
      });

      evtSource = new EventSource('/__api/output?token=' + encodeURIComponent(API_TOKEN));
      evtSource.onmessage = (e) => {
        const data = JSON.parse(e.data);
        if (data.type === 'stdout') addLine(data.text, '');
        else if (data.type === 'stderr') addLine(data.text, 'error');
        else if (data.type === 'exit') {
          const code = data.code;
          if (code === 0) {
            addLine('\\n✓ Process exited with code 0', 'success');
            setStatus('done', 'Completed successfully');
          } else {
            addLine('\\n✗ Process exited with code ' + code, 'error');
            setStatus('error', 'Failed (exit code ' + code + ')');
          }
          evtSource.close();
          evtSource = null;
        }
      };
      evtSource.onerror = () => {
        if (evtSource) { evtSource.close(); evtSource = null; }
      };
    }
  </script>

  <script>
      if (${autorun} && '${projectInfo.type}' !== 'android') {
        setTimeout(() => {
          const firstCmd = document.getElementById('cmd-0');
          if (firstCmd) firstCmd.click();
        }, 300);
      }
    </script>

</body>
</html>`;
}

// ─── RUN STUDIO SERVER STATE ────────────────────────────────────────────────────
let runServerPort = null;
let runServer = null;
let currentRunFolder = null;
let runProcesses = [];
let buildOutput = [];
let apiToken = crypto.randomBytes(24).toString('hex');

function registerRunStudio(ipcMain, { getMainWindow }) {
registerHandle(ipcMain, 'serve-folder', (event, folderPath) => {
  folderPath = validateSafePath(folderPath);
  if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
    throw new Error('Folder does not exist.');
  }
  apiToken = crypto.randomBytes(24).toString('hex');
  currentRunFolder = folderPath;
  buildOutput = [];
  runProcesses.forEach(p => { try { p.kill(); } catch(e) {} });
  runProcesses = [];

  if (!runServer) {
    runServer = http.createServer((req, res) => {
      if (!currentRunFolder) {
        res.writeHead(404);
        return res.end('No folder served');
      }

      const parsedUrl = new URL(req.url, 'http://localhost');
      const cleanUrl = parsedUrl.pathname;

      // SECURITY: only answer loopback Host headers, and require the
      // per-session API token on every /__api/* endpoint. This blocks CSRF and
      // DNS-rebinding from arbitrary browser pages.
      const hostHeader = String(req.headers.host || '');
      if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(hostHeader)) {
        res.writeHead(403);
        res.end('Forbidden host');
        return;
      }
      if (cleanUrl.startsWith('/__api/')) {
        const supplied = parsedUrl.searchParams.get('token') || '';
        const a = Buffer.from(supplied);
        const b = Buffer.from(apiToken);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Forbidden' }));
          return;
        }
      }

      // ─── API: Flutter Devices ──────────────────────────────────────────────
      if (cleanUrl === '/__api/flutter_devices' && req.method === 'GET') {
        const { exec } = require('child_process');
        exec('flutter devices --machine', (error, stdout, _stderr) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          if (error) {
            res.end(JSON.stringify([]));
          } else {
            res.end(stdout);
          }
        });
        return;
      }

      // ─── API: Run a command ───────────────────────────────────────────────
      // --- API: Simulator Run (smart: serve cached build or build-then-serve) ---
      if (cleanUrl === '/__api/simulator-run' && req.method === 'POST') {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
          try {
            JSON.parse(body);
            const fs = require('fs');
            const projectInfo = detectProjectType(currentRunFolder);
            const actualProjectPath = projectInfo && projectInfo.subdir ? path.join(currentRunFolder, projectInfo.subdir) : currentRunFolder;
            const buildWebPath = path.join(actualProjectPath, 'build', 'web');
            const indexPath = path.join(buildWebPath, 'index.html');
            
            // Kill only the simulator process, not the main run
            if (global.simulatorProc) { try { global.simulatorProc.kill(); } catch(e) {} }
            global.simulatorOutput = [];

            // Check if build/web/index.html already exists (cached build)
            if (fs.existsSync(indexPath)) {
              global.simulatorOutput.push({ type: 'stdout', text: 'Found cached build! Serving instantly...' });
              // Start a simple static server on port 8442
              startSimulatorStaticServer(buildWebPath, 8442);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, cached: true }));
              return;
            }

            // No cached build - run flutter build web
            const buildCmd = 'flutter build web';
            global.simulatorOutput.push({ type: 'stdout', text: 'No cached build found. Building...' });
            global.simulatorOutput.push({ type: 'stdout', text: 'RUNNING: ' + buildCmd });
            global.simulatorOutput.push({ type: 'stdout', text: 'Working directory: ' + actualProjectPath });

            global.simulatorProc = spawn(buildCmd, [], {
              cwd: actualProjectPath,
              shell: true,
              env: { ...process.env, FORCE_COLOR: '0' }
            });

            global.simulatorProc.stdout.on('data', (data) => {
              data.toString().split('\n').forEach(line => {
                if (line.trim()) global.simulatorOutput.push({ type: 'stdout', text: line });
              });
            });
            global.simulatorProc.stderr.on('data', (data) => {
              data.toString().split('\n').forEach(line => {
                if (line.trim()) global.simulatorOutput.push({ type: 'stderr', text: line });
              });
            });
            global.simulatorProc.on('close', (code) => {
              if (code === 0 && fs.existsSync(indexPath)) {
                global.simulatorOutput.push({ type: 'stdout', text: 'Build successful! Serving app...' });
                  startSimulatorStaticServer(buildWebPath, 8442);
              } else {
                global.simulatorOutput.push({ type: 'exit', code });
              }
            });

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, cached: false }));
          } catch(e) {
            res.writeHead(400); res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      }

      // --- API: Simulator SSE output stream ---
      if (cleanUrl === '/__api/simulator-output') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive'
        });
        if (!global.simulatorOutput) global.simulatorOutput = [];
        let lastIdx = 0;
        const interval = setInterval(() => {
          while (lastIdx < (global.simulatorOutput || []).length) {
            res.write('data: ' + JSON.stringify(global.simulatorOutput[lastIdx]) + '\n\n');
            lastIdx++;
          }
        }, 300);
        req.on('close', () => clearInterval(interval));
        return;
      }

            if (cleanUrl === '/__api/run' && req.method === 'POST') {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
          try {
              const { cmd } = JSON.parse(body);
              if (typeof cmd !== 'string' || !cmd) throw new Error('Missing command.');
              if (cmd === '__OPEN_SIMULATOR__') {
                const win = getMainWindow();
                if (win && !win.isDestroyed()) win.webContents.send('trigger-simulator');
                // Push a clean exit so Run Studio UI doesn't hang
                buildOutput.push({ type: 'stdout', text: 'Opening Simulator...' });
                buildOutput.push({ type: 'exit', code: 0 });
                res.writeHead(200); res.end(); return;
              }
              // SECURITY: only commands detected for this project may run.
              const detected = detectProjectType(currentRunFolder);
              const allowedCommands = new Set((detected.commands || []).map((c) => c.cmd));
              if (!allowedCommands.has(cmd)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Command is not allowed for this project.' }));
                return;
              }
            // Kill any existing build process
            runProcesses.forEach(p => { try { p.kill(); } catch(e) {} });
            runProcesses = [];
            buildOutput = [];

            const proc = spawn(cmd, [], {
              cwd: currentRunFolder,
              shell: true,
              env: { ...process.env, FORCE_COLOR: '0' }
            });
            runProcesses.push(proc);

            proc.stdout.on('data', (data) => {
              const lines = data.toString().split('\n');
              lines.forEach(line => {
                if (line.trim()) buildOutput.push({ type: 'stdout', text: line });
              });
            });
            proc.stderr.on('data', (data) => {
              const lines = data.toString().split('\n');
              lines.forEach(line => {
                if (line.trim()) buildOutput.push({ type: 'stderr', text: line });
              });
            });
            proc.on('close', (code) => {
              buildOutput.push({ type: 'exit', code: code === null ? -1 : code });
              runProcesses = runProcesses.filter(p => p !== proc);
            });
            proc.on('error', (err) => {
              buildOutput.push({ type: 'stderr', text: err.message });
              buildOutput.push({ type: 'exit', code: 1 });
            });

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch (e) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      }

      // ── API: Stop running process ─────────────────────────────
      if (cleanUrl === '/__api/stop' && req.method === 'POST') {
        runProcesses.forEach(p => { try { p.kill(); } catch(e) {} });
        runProcesses = [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      // ── API: SSE output stream ────────────────────────────────
      if (cleanUrl === '/__api/output') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive'
        });

        let sentIndex = 0;
        const interval = setInterval(() => {
          while (sentIndex < buildOutput.length) {
            const entry = buildOutput[sentIndex];
            res.write(`data: ${JSON.stringify(entry)}\n\n`);
            sentIndex++;
            // If we sent an exit event, stop polling
            if (entry.type === 'exit') {
              clearInterval(interval);
              res.end();
              return;
            }
          }
        }, 100);

        req.on('close', () => clearInterval(interval));
        return;
      }

      // ── Static file serving ───────────────────────────────────
      let filePath;
      if (cleanUrl === '/') {
        // Check if index.html exists
        const indexPath = path.join(currentRunFolder, 'index.html');
        if (fs.existsSync(indexPath)) {
          filePath = indexPath;
        } else {
          // No index.html → show Smart Dashboard
          const projectInfo = detectProjectType(currentRunFolder);
          const autorun = parsedUrl.searchParams.get('autorun') === 'true';
          const simulator = parsedUrl.searchParams.get('simulator') === 'true';
          const dashboard = generateSmartDashboard(currentRunFolder, projectInfo, autorun, simulator);
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(dashboard);
          return;
        }
      } else {
        filePath = resolveWithin(currentRunFolder, cleanUrl);
        if (!filePath) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
      }
      
      const extname = path.extname(filePath).toLowerCase();
      const mimeTypes = {
        '.html': 'text/html', '.htm': 'text/html',
        '.js': 'text/javascript', '.mjs': 'text/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
        '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
        '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
        '.mp4': 'video/mp4', '.webm': 'video/webm',
        '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
        '.xml': 'application/xml', '.txt': 'text/plain',
        '.map': 'application/json',
      };
      const contentType = mimeTypes[extname] || 'application/octet-stream';
      
      fs.readFile(filePath, (err, content) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found: ' + cleanUrl);
        } else {
          res.writeHead(200, { 'Content-Type': contentType });
          res.end(content);
        }
      });
    });
    runServer.on('error', (err) => {
      console.error('Run server error:', err);
    });
    return new Promise((resolve) => {
      runServer.listen(0, '127.0.0.1', () => {
        runServerPort = runServer.address().port;
        console.log('Run server listening on ' + runServerPort);
        resolve(runServerPort);
      });
    });
  }
  return runServerPort;
});
}

/** Stop the Run Studio servers and any processes they spawned. */
function shutdownRunStudio() {
  runProcesses.forEach((p) => { try { p.kill(); } catch { /* already dead */ } });
  runProcesses = [];
  if (global.simulatorProc) {
    try { global.simulatorProc.kill(); } catch { /* already dead */ }
    global.simulatorProc = null;
  }
  if (runServer) {
    try { runServer.close(); } catch { /* already closed */ }
    runServer = null;
  }
  if (simulatorServer) {
    try { simulatorServer.close(); } catch { /* already closed */ }
    simulatorServer = null;
  }
  runServerPort = null;
  currentRunFolder = null;
}

module.exports = { registerRunStudio, detectProjectType, shutdownRunStudio };
