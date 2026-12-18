/* GKIKA — admin panel helpers (Meta Pixel / statistics settings). Advon Media, 30 Nov 2026.
   • Settings live in Netlify Blobs: a save shows on the site at once and NEVER deploys (0 credits).
   • The login code is never stored anywhere readable: only a salted PBKDF2-SHA256 hash (600,000 rounds) is in _pass.mjs,
     or in Blobs after the owner changes the code from the panel. No Netlify environment variable is needed.
   • 10 wrong codes in an hour from one address lock that address for an hour. Sessions are signed with a random secret
     that exists only in Blobs (never in the repository), and last 12 hours. */
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import PASS from "./_pass.mjs";

export const content = () => getStore({ name: "gkika-content", consistency: "strong" });
export const images = () => getStore("gkika-images");
const auth = () => getStore({ name: "gkika-auth", consistency: "strong" });

export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });

const ITER = 600000;
export const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const pbkdf2 = (code, saltHex, iter) => new Promise((res, rej) =>
  crypto.pbkdf2(normCode(code), Buffer.from(saltHex, "hex"), iter || ITER, 32, "sha256", (e, k) => (e ? rej(e) : res(k))));
export async function makeHash(code) { const salt = crypto.randomBytes(16).toString("hex"); return { salt, hash: (await pbkdf2(code, salt, ITER)).toString("hex"), iter: ITER }; }

async function currentPass() {
  try { const t = await auth().get("pass.json"); if (t) return JSON.parse(t); } catch (e) {}
  return PASS;
}
async function checkCode(code) {
  const n = normCode(code); if (n.length < 12 || n.length > 40) return false;
  const p = await currentPass(); if (!p || !p.salt || !p.hash) return false;
  const k = await pbkdf2(n, p.salt, p.iter); const h = Buffer.from(p.hash, "hex");
  return h.length === k.length && crypto.timingSafeEqual(h, k);
}

const ipOf = (req, context) => (context && context.ip) || req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for") || "?";
const ipKey = (ip) => crypto.createHash("sha256").update("gkika:" + ip).digest("hex").slice(0, 24);
async function fails() { try { return JSON.parse((await auth().get("fails.json")) || "{}"); } catch (e) { return {}; } }
export async function locked(req, context) {
  const f = await fails(), r = f[ipKey(ipOf(req, context))]; return !!(r && r.n >= 10 && Date.now() - r.t < 3600e3);
}
async function noteFail(req, context) {
  const f = await fails(), k = ipKey(ipOf(req, context)), now = Date.now();
  Object.keys(f).forEach((x) => { if (now - f[x].t > 3600e3) delete f[x]; });
  const r = f[k] && now - f[k].t < 3600e3 ? f[k] : { n: 0, t: now }; r.n++; f[k] = r;
  await auth().set("fails.json", JSON.stringify(f));
}
async function clearFail(req, context) { const f = await fails(), k = ipKey(ipOf(req, context)); if (f[k]) { delete f[k]; await auth().set("fails.json", JSON.stringify(f)); } }

async function secret() {
  const a = auth(); let s = await a.get("secret");
  if (!s) { s = crypto.randomBytes(32).toString("hex"); await a.set("secret", s); }
  return s;
}
const b64 = (s) => Buffer.from(s).toString("base64url");
async function sign(payload) { const body = b64(JSON.stringify(payload)); const mac = crypto.createHmac("sha256", await secret()).update(body).digest("base64url"); return body + "." + mac; }

/* POST {code} -> {ok, token} */
export async function login(req, context, code) {
  if (await locked(req, context)) return { status: 429, body: { ok: false, error: "locked" } };
  const ok = await checkCode(code).catch(() => false);
  if (!ok) { await noteFail(req, context); await new Promise((r) => setTimeout(r, 700)); return { status: 401, body: { ok: false, error: "code" } }; }
  await clearFail(req, context);
  const p = await currentPass();
  return { status: 200, body: { ok: true, token: await sign({ exp: Date.now() + 12 * 3600e3, v: p.hash.slice(0, 12) }) } };
}
/* Every save sends the session, never the code. A session dies when the code is changed. */
export async function authed(req) {
  const t = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const [body, mac] = t.split("."); if (!body || !mac) return false;
  const want = crypto.createHmac("sha256", await secret()).update(body).digest("base64url");
  if (want.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return false;
  try { const p = JSON.parse(Buffer.from(body, "base64url").toString()); const cur = await currentPass(); return p.exp > Date.now() && p.v === cur.hash.slice(0, 12); } catch (e) { return false; }
}
export async function changeCode(req, context, oldCode, newCode) {
  if (await locked(req, context)) return { status: 429, body: { ok: false, error: "locked" } };
  if (!(await checkCode(oldCode))) { await noteFail(req, context); return { status: 401, body: { ok: false, error: "code" } }; }
  const n = normCode(newCode); if (n.length < 12 || n.length > 40) return { status: 400, body: { ok: false, error: "short" } };
  const h = await makeHash(n); await auth().set("pass.json", JSON.stringify(h));
  return { status: 200, body: { ok: true, token: await sign({ exp: Date.now() + 12 * 3600e3, v: h.hash.slice(0, 12) }) } };
}
