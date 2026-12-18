/* /api/rl/* — GKIKA admin panel. Advon Media.
   • Texts, photos and Google titles of every page (Greek + English) → Blobs «gkika-content/content.json»;
     the edge function (rl.js) applies them to the pages as they are served. Saves never deploy (0 credits).
   • Meta Pixel / Google Analytics IDs → «settings.json» (they load only after the visitor presses «Αποδοχή»).
   • Photos the owner uploads → Blobs «gkika-images», served from /api/rl/img/<key>.
   • Every content save keeps the previous version (last 30) so a mistake can be undone from the panel. */
import { content, images, json, login, authed, changeCode } from "./_lib.mjs";

const ID = /^[0-9a-f]{9}$/, IMG = /^\/api\/rl\/img\/[0-9a-f]{24}\.(webp|jpg|png)$/, PATH = /^\/[a-z0-9\/._-]{0,120}$/;
const ORIGINAL = "0000-00-00T00-00-00-000Z";
const str = (v, max) => typeof v === "string" && v.length <= max;

function cleanSettings(b) {
  b = b || {};
  const px = String(b.px || "").replace(/\D/g, "");
  const ga = String(b.ga || "").trim().toUpperCase();
  return {
    px: /^\d{8,20}$/.test(px) ? px : "", pxOn: !!b.pxOn && /^\d{8,20}$/.test(px),
    ga: /^G-[A-Z0-9]{4,16}$/.test(ga) ? ga : "", gaOn: !!b.gaOn && /^G-[A-Z0-9]{4,16}$/.test(ga),
    at: new Date().toISOString()
  };
}
/* merge a change set {t,i,seo} into the stored content; null = back to the original */
function merge(cur, ch) {
  const out = { t: Object.assign({}, cur.t), i: Object.assign({}, cur.i), seo: Object.assign({}, cur.seo) };
  for (const [id, v] of Object.entries(ch.t || {})) {
    if (!ID.test(id)) throw "id";
    if (v === null) { delete out.t[id]; continue; }
    if (!Array.isArray(v) || !v.length || v.length > 60 || !v.every((x) => str(x, 6000))) throw "text";
    out.t[id] = v.map((x) => x.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""));
  }
  for (const [id, v] of Object.entries(ch.i || {})) {
    if (!ID.test(id)) throw "id";
    if (v === null) { delete out.i[id]; continue; }
    const o = {};
    if (v.src !== undefined) { if (!IMG.test(v.src)) throw "img"; o.src = v.src; o.w = Math.min(8000, Math.max(1, v.w | 0)); o.h = Math.min(8000, Math.max(1, v.h | 0)); }
    if (v.alt !== undefined) { if (!str(v.alt, 400)) throw "alt"; o.alt = v.alt; }
    if (!Object.keys(o).length) delete out.i[id]; else out.i[id] = o;
  }
  for (const [p, v] of Object.entries(ch.seo || {})) {
    if (!PATH.test(p)) throw "path";
    if (v === null) { delete out.seo[p]; continue; }
    const o = {};
    if (v.title) { if (!str(v.title, 140)) throw "title"; o.title = v.title.trim(); }
    if (v.desc) { if (!str(v.desc, 400)) throw "desc"; o.desc = v.desc.trim(); }
    if (!Object.keys(o).length) delete out.seo[p]; else out.seo[p] = o;
  }
  return out;
}
async function readContent(c) { const t = await c.get("content.json"); const d = t ? JSON.parse(t) : {}; return { t: d.t || {}, i: d.i || {}, seo: d.seo || {}, at: d.at || null }; }

export default async (req, context) => {
  const url = new URL(req.url), op = url.pathname.replace(/^\/api\/rl\/?/, "");
  if (op === "ping") return json({ ok: true, live: true, v: 2 });

  /* public: photos the owner uploaded */
  if (req.method === "GET" && op.startsWith("img/")) {
    const key = op.slice(4); if (!/^[0-9a-f]{24}\.(webp|jpg|png)$/.test(key)) return new Response("not found", { status: 404 });
    const r = await images().getWithMetadata(key, { type: "arrayBuffer" });
    if (!r) return new Response("not found", { status: 404 });
    return new Response(r.data, { headers: { "content-type": (r.metadata && r.metadata.type) || "image/webp", "cache-control": "public, max-age=31536000, immutable" } });
  }

  if (req.method === "POST" && op === "login") {
    let b = {}; try { b = await req.json(); } catch (e) {}
    const r = await login(req, context, b.code); return json(r.body, r.status);
  }
  if (req.method === "POST" && op === "code") {
    let b = {}; try { b = await req.json(); } catch (e) {}
    const r = await changeCode(req, context, b.old, b.code); return json(r.body, r.status);
  }
  if (!(await authed(req))) return json({ ok: false, error: "auth" }, 401);
  const c = content();

  if (op === "state" && req.method === "GET") {
    const t = await c.get("settings.json");
    return json({ ok: true, settings: t ? JSON.parse(t) : null, content: await readContent(c) });
  }
  if (op === "save" && req.method === "POST") { // Pixel / Analytics
    const raw = await req.text(); if (raw.length > 4000) return json({ ok: false, error: "size" }, 413);
    let b; try { b = JSON.parse(raw); } catch (e) { return json({ ok: false, error: "bad" }, 400); }
    const st = cleanSettings(b);
    if (b.px && !st.px) return json({ ok: false, error: "px" }, 400);
    if (b.ga && !st.ga) return json({ ok: false, error: "ga" }, 400);
    await c.set("settings.json", JSON.stringify(st));
    return json({ ok: true, settings: st });
  }
  if (op === "content" && req.method === "POST") { // texts / photos / Google titles
    const raw = await req.text(); if (raw.length > 600000) return json({ ok: false, error: "size" }, 413);
    let b; try { b = JSON.parse(raw); } catch (e) { return json({ ok: false, error: "bad" }, 400); }
    const cur = await readContent(c);
    let next; try { next = merge(cur, b); } catch (e) { return json({ ok: false, error: String(e) }, 400); }
    next.at = new Date().toISOString();
    const s = JSON.stringify(next); if (s.length > 900000) return json({ ok: false, error: "size" }, 413);
    { // keep the previous version (the very first one = the site as delivered, kept for ever)
      await c.set("history/" + (cur.at ? cur.at.replace(/[:.]/g, "-") : ORIGINAL) + ".json", JSON.stringify(cur));
      const { blobs } = await c.list({ prefix: "history/" });
      const old = blobs.map((x) => x.key).filter((k) => !k.includes(ORIGINAL)).sort().slice(0, -30);
      await Promise.all(old.map((k) => c.delete(k)));
    }
    await c.set("content.json", s);
    return json({ ok: true, content: next });
  }
  if (op === "history" && req.method === "GET") {
    const { blobs } = await c.list({ prefix: "history/" });
    return json({ ok: true, list: blobs.map((x) => x.key).sort().reverse() });
  }
  if (op === "restore" && req.method === "POST") {
    let b = {}; try { b = await req.json(); } catch (e) {}
    if (!/^history\/[0-9TZ-]+\.json$/.test(b.key || "")) return json({ ok: false, error: "bad" }, 400);
    const t = await c.get(b.key); if (!t) return json({ ok: false, error: "missing" }, 404);
    const cur = await readContent(c), old = JSON.parse(t);
    if (cur.at) await c.set("history/" + cur.at.replace(/[:.]/g, "-") + ".json", JSON.stringify(cur));
    old.at = new Date().toISOString();
    await c.set("content.json", JSON.stringify(old));
    return json({ ok: true, content: old });
  }
  if (op === "img" && req.method === "POST") { // upload a photo (the panel resizes it first)
    const type = req.headers.get("content-type") || "";
    const ext = type.includes("webp") ? "webp" : type.includes("png") ? "png" : type.includes("jpeg") ? "jpg" : null;
    if (!ext) return json({ ok: false, error: "type" }, 415);
    const buf = await req.arrayBuffer(); if (!buf.byteLength || buf.byteLength > 3e6) return json({ ok: false, error: "size" }, 413);
    const key = [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, "0")).join("") + "." + ext;
    await images().set(key, buf, { metadata: { type: type.split(";")[0], at: new Date().toISOString() } });
    return json({ ok: true, src: "/api/rl/img/" + key });
  }
  return json({ ok: false, error: "not_found" }, 404);
};
export const config = { path: "/api/rl/*" };
