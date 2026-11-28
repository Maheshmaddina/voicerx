// Vercel serverless entry: every /api/* request is rewritten here (see vercel.json).
import { api, send } from '../lib/app.js';

export default async function handler(req, res) {
  const url = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
  // vercel.json rewrites /api/<path> to /api?__path=<path>; rebuild the original path.
  const sub = url.searchParams.get('__path');
  if (sub !== null) { url.pathname = '/api/' + sub; url.searchParams.delete('__path'); }
  try {
    await api(req, res, url);
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'server error' });
  }
}
