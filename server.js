const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'raffle-data.json');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Default initial state
const freshState = () => ({
  employees: [],
  winners: [],
  allowed: [],
  pending: [],
  ids: {},
  rounds: [],
  live: null,
  log: [],
  evInfo: {},
  activeId: null,
  resetAt: 0,
  empResetAt: 0,
  winResetAt: 0,
  allowedResetAt: 0,
  empDeleted: {},
  winDeleted: {},
  lastUpdated: new Date().toISOString()
});

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const content = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(content);
      return {
        employees: Array.isArray(parsed.employees) ? parsed.employees : [],
        winners: Array.isArray(parsed.winners) ? parsed.winners : [],
        allowed: Array.isArray(parsed.allowed) ? parsed.allowed : [],
        pending: Array.isArray(parsed.pending) ? parsed.pending : [],
        ids: parsed.ids && typeof parsed.ids === 'object' ? parsed.ids : {},
        rounds: Array.isArray(parsed.rounds) ? parsed.rounds : [],
        live: parsed.live || null,
        log: Array.isArray(parsed.log) ? parsed.log : [],
        evInfo: parsed.evInfo && typeof parsed.evInfo === 'object' ? parsed.evInfo : {},
        activeId: parsed.activeId || null,
        resetAt: Number(parsed.resetAt) || 0,
        empResetAt: Number(parsed.empResetAt) || 0,
        winResetAt: Number(parsed.winResetAt) || 0,
        allowedResetAt: Number(parsed.allowedResetAt) || 0,
        empDeleted: parsed.empDeleted && typeof parsed.empDeleted === 'object' ? parsed.empDeleted : {},
        winDeleted: parsed.winDeleted && typeof parsed.winDeleted === 'object' ? parsed.winDeleted : {},
        lastUpdated: parsed.lastUpdated || new Date().toISOString()
      };
    }
  } catch (err) {
    console.error('[MHC Raffle Server] Error reading data file:', err.message);
  }
  const init = freshState();
  saveData(init);
  return init;
}

function saveData(data) {
  const tempFile = `${DATA_FILE}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tempFile, DATA_FILE);
    return true;
  } catch (err) {
    console.error('[MHC Raffle Server] Error writing data file:', err.message);
    try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch (_) {}
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
      return true;
    } catch (e) {
      console.error('[MHC Raffle Server] Direct write fallback error:', e.message);
      return false;
    }
  }
}

// Merge state
function mergeRaffleData(serverState, incoming) {
  if (!incoming || typeof incoming !== 'object') return serverState;

  const srvResetAt = Number(serverState.resetAt) || 0;
  const inResetAt = Number(incoming.resetAt) || 0;

  // Stale client guard: ignore pre-reset data from clients that haven't synced the reset yet
  if (inResetAt < srvResetAt) {
    return serverState;
  }

  // Authoritative reset / replace
  if (incoming.forceReplace === true || inResetAt > srvResetAt) {
    const nextRst = inResetAt > srvResetAt ? inResetAt : Date.now();
    return {
      employees: Array.isArray(incoming.employees) ? incoming.employees : [],
      winners: Array.isArray(incoming.winners) ? incoming.winners : [],
      allowed: Array.isArray(incoming.allowed) ? incoming.allowed : [],
      pending: Array.isArray(incoming.pending) ? incoming.pending : [],
      ids: (incoming.ids && typeof incoming.ids === 'object') ? incoming.ids : (serverState.ids || {}),
      rounds: Array.isArray(incoming.rounds) ? incoming.rounds : [],
      log: Array.isArray(incoming.log) ? incoming.log : [],
      evInfo: (incoming.evInfo && typeof incoming.evInfo === 'object') ? incoming.evInfo : {},
      activeId: incoming.activeId !== undefined ? incoming.activeId : null,
      live: incoming.live !== undefined ? incoming.live : null,
      resetAt: nextRst,
      empResetAt: Math.max(Number(incoming.empResetAt) || 0, Number(serverState.empResetAt) || 0),
      winResetAt: Math.max(Number(incoming.winResetAt) || 0, Number(serverState.winResetAt) || 0),
      allowedResetAt: Math.max(Number(incoming.allowedResetAt) || 0, Number(serverState.allowedResetAt) || 0),
      empDeleted: (incoming.empDeleted && typeof incoming.empDeleted === 'object') ? incoming.empDeleted : {},
      winDeleted: (incoming.winDeleted && typeof incoming.winDeleted === 'object') ? incoming.winDeleted : {},
      lastUpdated: new Date().toISOString()
    };
  }

  const srvEmpRst = Number(serverState.empResetAt) || 0;
  const inEmpRst = Number(incoming.empResetAt) || 0;
  const srvWinRst = Number(serverState.winResetAt) || 0;
  const inWinRst = Number(incoming.winResetAt) || 0;
  const srvAllowRst = Number(serverState.allowedResetAt) || 0;
  const inAllowRst = Number(incoming.allowedResetAt) || 0;

  const result = {
    ...serverState,
    resetAt: srvResetAt,
    empResetAt: Math.max(srvEmpRst, inEmpRst),
    winResetAt: Math.max(srvWinRst, inWinRst),
    allowedResetAt: Math.max(srvAllowRst, inAllowRst)
  };

  // Merge deletion tombstones
  const empDeleted = { ...(serverState.empDeleted || {}) };
  if (incoming.empDeleted && typeof incoming.empDeleted === 'object') {
    Object.keys(incoming.empDeleted).forEach(k => {
      empDeleted[k] = Math.max(Number(empDeleted[k]) || 0, Number(incoming.empDeleted[k]) || 0);
    });
  }
  const winDeleted = { ...(serverState.winDeleted || {}) };
  if (incoming.winDeleted && typeof incoming.winDeleted === 'object') {
    Object.keys(incoming.winDeleted).forEach(k => {
      winDeleted[k] = Math.max(Number(winDeleted[k]) || 0, Number(incoming.winDeleted[k]) || 0);
    });
  }
  result.empDeleted = empDeleted;
  result.winDeleted = winDeleted;

  // 1. Employees (keep winners in registered employees pool; honor tombstones and empResetAt)
  if (inEmpRst > srvEmpRst) {
    result.employees = Array.isArray(incoming.employees) ? incoming.employees : [];
    result.empDeleted = (incoming.empDeleted && typeof incoming.empDeleted === 'object') ? incoming.empDeleted : {};
  } else if (Array.isArray(incoming.employees) && inEmpRst >= srvEmpRst) {
    const empMap = new Map();
    serverState.employees.forEach(e => {
      if (e && e.id) {
        const k = String(e.id).trim().toLowerCase();
        if (!(empDeleted[k] && (Number(e.at) || 0) <= empDeleted[k])) empMap.set(k, e);
      }
    });
    incoming.employees.forEach(e => {
      if (e && e.id) {
        const k = String(e.id).trim().toLowerCase();
        if (!(empDeleted[k] && (Number(e.at) || 0) <= empDeleted[k])) empMap.set(k, e);
      }
    });
    result.employees = Array.from(empMap.values());
  }

  // 2. Allowed list
  if (inAllowRst > srvAllowRst) {
    result.allowed = Array.isArray(incoming.allowed) ? incoming.allowed : [];
  } else if (Array.isArray(incoming.allowed) && inAllowRst >= srvAllowRst) {
    const allowMap = new Map();
    serverState.allowed.forEach(a => { if (a && a.id) allowMap.set(String(a.id).trim().toLowerCase(), a); });
    incoming.allowed.forEach(a => { if (a && a.id) allowMap.set(String(a.id).trim().toLowerCase(), a); });
    result.allowed = Array.from(allowMap.values());
  }

  // 3. Pending manual entries
  if (Array.isArray(incoming.pending)) {
    const allowedIds = new Set(result.allowed.map(a => a && a.id ? String(a.id).trim().toLowerCase() : ''));
    const empIds = new Set(result.employees.map(e => e && e.id ? String(e.id).trim().toLowerCase() : ''));
    result.pending = incoming.pending.filter(p => p && p.id && !allowedIds.has(String(p.id).trim().toLowerCase()) && !empIds.has(String(p.id).trim().toLowerCase()));
  }

  // 4. Winners (smart merge by normalized ID; honor tombstones and winResetAt)
  if (inWinRst > srvWinRst) {
    result.winners = Array.isArray(incoming.winners) ? incoming.winners : [];
    result.winDeleted = (incoming.winDeleted && typeof incoming.winDeleted === 'object') ? incoming.winDeleted : {};
  } else if (Array.isArray(incoming.winners) && inWinRst >= srvWinRst) {
    const winMap = new Map();
    serverState.winners.forEach(w => {
      if (w && w.id) {
        const k = String(w.id).trim().toLowerCase();
        if (!(winDeleted[k] && (Number(w.wonAt || w.at) || 0) <= winDeleted[k])) winMap.set(k, { ...w });
      }
    });
    incoming.winners.forEach(w => {
      if (w && w.id) {
        const k = String(w.id).trim().toLowerCase();
        if (!(winDeleted[k] && (Number(w.wonAt || w.at) || 0) <= winDeleted[k])) {
          const prev = winMap.get(k);
          winMap.set(k, prev ? { ...prev, ...w } : w);
        }
      }
    });
    result.winners = Array.from(winMap.values()).sort((a, b) => Number(a.wonAt || a.at || 0) - Number(b.wonAt || b.at || 0));
  }

  // 5. Rounds
  if (Array.isArray(incoming.rounds)) {
    result.rounds = incoming.rounds;
  }

  // 6. Security IDs
  if (incoming.ids && typeof incoming.ids === 'object') {
    result.ids = { ...serverState.ids, ...incoming.ids };
  }

  // 7. Live Real-Time Draw Event (prevent stale/older timestamp overwrite)
  if (incoming.live !== undefined && incoming.live !== null) {
    const curLiveTs = (serverState.live && serverState.live.ts) ? Number(serverState.live.ts) : 0;
    const inLiveTs = incoming.live.ts ? Number(incoming.live.ts) : 0;
    if (!serverState.live || inLiveTs >= curLiveTs) {
      result.live = incoming.live;
    }
  }

  // 8. Draw Log
  if (Array.isArray(incoming.log)) {
    result.log = incoming.log;
  }

  // 9. Event Info
  if (incoming.evInfo && typeof incoming.evInfo === 'object') {
    result.evInfo = incoming.evInfo;
  }

  // 10. Active Round ID
  if (incoming.activeId !== undefined) {
    result.activeId = incoming.activeId;
  }

  result.lastUpdated = new Date().toISOString();
  return result;
}

// MIME types dictionary
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

const server = http.createServer((req, res) => {
  // Global CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(parsedUrl.pathname);

  // Health check endpoint
  if (pathname === '/health' || pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      status: 'ok',
      service: 'MHC Christmas Party Registration & Raffle Draw',
      version: '1.0.0',
      uptime: process.uptime(),
      timestamp: new Date().toISOString()
    }));
  }

  // GET /api/data -> Retrieve full raffle data
  if (pathname === '/api/data' && req.method === 'GET') {
    const data = loadData();
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    return res.end(JSON.stringify(data));
  }

  // POST /api/sync -> Sync raffle data
  if (pathname === '/api/sync' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      // Safeguard max payload 15MB
      if (body.length > 15 * 1024 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        req.destroy();
      }
    });

    req.on('end', () => {
      try {
        const payload = JSON.parse(body);
        const currentState = loadData();
        const mergedState = mergeRaffleData(currentState, payload);

        const success = saveData(mergedState);
        if (success) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            data: mergedState,
            lastUpdated: mergedState.lastUpdated
          }));
        } else {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Failed to write data on server' }));
        }
      } catch (err) {
        console.error('[MHC Raffle Server] JSON parse error on sync:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Malformed JSON payload' }));
      }
    });
    return;
  }

  // POST /api/reset -> Authoritative reset / replace of raffle state
  if (pathname === '/api/reset' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 15 * 1024 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        req.destroy();
      }
    });

    req.on('end', () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const currentState = loadData();
        payload.forceReplace = true;
        payload.resetAt = Math.max(Number(payload.resetAt) || 0, (Number(currentState.resetAt) || 0) + 1, Date.now());
        const nextState = mergeRaffleData(currentState, payload);

        const success = saveData(nextState);
        if (success) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            data: nextState,
            lastUpdated: nextState.lastUpdated
          }));
        } else {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Failed to write data on server' }));
        }
      } catch (err) {
        console.error('[MHC Raffle Server] JSON parse error on reset:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Malformed JSON payload' }));
      }
    });
    return;
  }

  // Static File Serving
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (pathname === '/' || pathname === '') {
      pathname = '/index.html';
    }

    const safePath = path.normalize(path.join(__dirname, pathname));

    if (!safePath.startsWith(__dirname)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('Forbidden');
    }

    fs.stat(safePath, (err, stats) => {
      if (err || !stats.isFile()) {
        const indexPath = path.join(__dirname, 'index.html');
        if (fs.existsSync(indexPath)) {
          const ext = path.extname(indexPath).toLowerCase();
          const contentType = MIME_TYPES[ext] || 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': contentType });
          return fs.createReadStream(indexPath).pipe(res);
        }
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('File Not Found');
      }

      const ext = path.extname(safePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType });
      fs.createReadStream(safePath).pipe(res);
    });
    return;
  }

  res.writeHead(405, { 'Content-Type': 'text/plain' });
  res.end('Method Not Allowed');
});

server.listen(PORT, () => {
  console.log(`[MHC Raffle Server] May Harvest Christmas Party Registration System live on http://localhost:${PORT}`);
  console.log(`[MHC Raffle Server] Storage: ${DATA_FILE}`);
});
