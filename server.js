// VoiceRx server for Docker / local use. Starts without any API keys or .env file.
import http from 'node:http';
import { api, serveStatic, send } from './lib/app.js';

const PORT = Number(process.env.PORT || 3000);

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
