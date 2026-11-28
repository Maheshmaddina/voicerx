// VoiceRx server: zero dependencies, serves the app and stores patients/visits in a JSON file.
// Starts without any API keys or .env file.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const SEED = {
  clinic: { name: 'Sri Sai Clinic', doctor: 'Dr. A. Sharma, MBBS', regNo: 'MCI-123456', address: 'Main Road, Guntur', phone: '98xxxxxx10' },
  patients: [
    { id: 'p1', name: 'Ramesh Kumar', age: 45, sex: 'M', phone: '', createdAt: '2026-11-10' },
    { id: 'p2', name: 'Sunita Devi', age: 32, sex: 'F', phone: '', createdAt: '2026-11-12' },
    { id: 'p3', name: 'Mohammed Irfan', age: 58, sex: 'M', phone: '', createdAt: '2026-11-15' },
    { id: 'p4', name: 'Lakshmi Reddy', age: 67, sex: 'F', phone: '', createdAt: '2026-11-18' },
    { id: 'p5', name: 'Ramesh Babu', age: 29, sex: 'M', phone: '', createdAt: '2026-11-20' },
  ],
  visits: [
    { id: 'v1', patientId: 'p3', date: '2026-11-15', note: { diagnosis: 'Type 2 diabetes, hypertension', complaints: ['Routine check'], vitals: { bp: '146/92 mmHg', sugar: '182 mg/dL' }, medicines: [{ drug: 'Metformin', strength: '500 mg', dose: '1', frequency: 'Twice daily (1-0-1)', timing: 'After food', duration: '1 month' }, { drug: 'Amlodipine', strength: '5 mg', dose: '1', frequency: 'Once daily (1-0-0)', timing: '', duration: '1 month' }], tests: ['HbA1c'], followUp: '2026-12-15' } },
    { id: 'v2', patientId: 'p4', date: '2026-11-18', note: { diagnosis: 'Osteoarthritis knee', complaints: ['Joint pain'], vitals: { bp: '130/80 mmHg' }, medicines: [{ drug: 'Aceclofenac', strength: '100 mg', dose: '1', frequency: 'When needed (SOS)', timing: 'After food', duration: '' }, { drug: 'Calcium', strength: '500 mg', dose: '1', frequency: 'Once daily (1-0-0)', timing: '', duration: '1 month' }], tests: [], followUp: '' } },
  ],
};

function loadDb() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(SEED, null, 2));
    return structuredClone(SEED);
  }
}
let db = loadDb();
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};

const readBody = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
  req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
  req.on('error', reject);
});

// Simple fuzzy name search so "Ramesh" finds both Rameshes and the doctor can pick.
function searchPatients(q) {
  const s = q.toLowerCase().trim();
  if (!s) return db.patients.slice(-20).reverse();
  return db.patients.filter((p) => p.name.toLowerCase().includes(s) || s.split(' ').some((w) => w.length > 2 && p.name.toLowerCase().includes(w)))
    .map((p) => ({ ...p, lastVisit: db.visits.filter((v) => v.patientId === p.id).map((v) => v.date).sort().pop() || null }));
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  if (req.method === 'GET' && parts[1] === 'health') return send(res, 200, { ok: true });
  if (parts[1] === 'clinic') {
    if (req.method === 'GET') return send(res, 200, db.clinic);
    if (req.method === 'PUT') { db.clinic = { ...db.clinic, ...(await readBody(req)) }; save(); return send(res, 200, db.clinic); }
  }
  if (parts[1] === 'patients') {
    if (req.method === 'GET' && parts.length === 2) return send(res, 200, searchPatients(url.searchParams.get('q') || ''));
    if (req.method === 'GET' && parts[3] === 'visits') return send(res, 200, db.visits.filter((v) => v.patientId === parts[2]).sort((a, b) => b.date.localeCompare(a.date)));
    if (req.method === 'POST') {
      const b = await readBody(req);
      if (!b.name) return send(res, 400, { error: 'name required' });
      const p = { id: randomUUID().slice(0, 8), name: b.name, age: b.age || null, sex: b.sex || '', phone: b.phone || '', createdAt: new Date().toISOString().slice(0, 10) };
      db.patients.push(p); save();
      return send(res, 201, p);
    }
  }
  if (parts[1] === 'visits') {
    if (req.method === 'GET') {
      const today = new Date().toISOString().slice(0, 10);
      const list = db.visits.filter((v) => !url.searchParams.get('today') || v.date === today).sort((a, b) => (b.createdAt || b.date).localeCompare(a.createdAt || a.date));
      return send(res, 200, list.map((v) => ({ ...v, patient: db.patients.find((p) => p.id === v.patientId) })));
    }
    if (req.method === 'POST') {
      const b = await readBody(req);
      if (!b.patientId || !b.note) return send(res, 400, { error: 'patientId and note required' });
      const v = { id: randomUUID().slice(0, 8), patientId: b.patientId, date: new Date().toISOString().slice(0, 10), createdAt: new Date().toISOString(), note: b.note };
      db.visits.push(v); save();
      return send(res, 201, v);
    }
  }
  return send(res, 404, { error: 'not found' });
}

function serveStatic(res, pathname) {
  // public/ for the app, src/ so the browser can import the same parser the tests use
  const base = pathname.startsWith('/src/') ? ROOT : path.join(ROOT, 'public');
  const file = path.normalize(path.join(base, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(base)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(file, (err, data) => {
    if (err) {
      // unknown paths fall back to the app shell
      return fs.readFile(path.join(ROOT, 'public', 'index.html'), (e2, html) => (e2 ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, html, MIME['.html'])));
    }
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    serveStatic(res, decodeURIComponent(url.pathname));
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`VoiceRx running on http://localhost:${PORT}`));
