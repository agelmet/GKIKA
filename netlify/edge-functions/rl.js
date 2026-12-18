/* GKIKA — runs in front of every page (Netlify Edge). Advon Media, Dec 2026.
   1. Puts the owner's Meta Pixel / Google Analytics IDs (admin panel) into window.ADVON_TRACKERS.
      Nothing loads from Meta or Google here: consent.js loads them only after the visitor presses «Αποδοχή».
   2. Applies the texts, photos and Google titles the owner changed in the admin panel (Netlify Blobs «content.json»).
      A save in the panel shows on the site at once and never deploys (0 credits).
   ?rl-raw=1 returns the page as built (the panel needs the original texts). */
import { getStore } from "@netlify/blobs";

/* RL-CORE */
/* RL-CORE — shared by the edge function (netlify/edge-functions/rl.js) and the admin panel (admin.html).
   Keep the two copies identical (they are pasted between the RL-CORE markers by tools/inline_core.py). */
var RLC = (function () {
  var RAW = { script: 1, style: 1, svg: 1, noscript: 1, template: 1, textarea: 1, title: 1 };
  var VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, param: 1, source: 1, track: 1, wbr: 1 };
  var TAG = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s=>\/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  /* element whose start tag ends at `inner` (index right after '>'), tag name `name`:
     -> {end: index of its closing tag, after: index after closing tag, segs: [[s,e],...] non-blank text pieces} */
  function element(html, inner, name) {
    var depth = 1, segs = [], pos = inner, m;
    TAG.lastIndex = inner;
    while ((m = TAG.exec(html))) {
      if (m.index > pos && /\S/.test(html.slice(pos, m.index))) segs.push([pos, m.index]);
      pos = TAG.lastIndex;
      if (!m[2]) continue; // comment / doctype
      var nm = m[2].toLowerCase();
      if (m[1]) { // closing tag
        if (nm === name && --depth === 0) return { end: m.index, after: TAG.lastIndex, segs: segs };
        continue;
      }
      if (RAW[nm] && !m[4]) { // jump over raw content
        var re = new RegExp("</" + nm + "\\s*>", "ig"); re.lastIndex = TAG.lastIndex;
        var c = re.exec(html); if (!c) break;
        pos = re.lastIndex; TAG.lastIndex = re.lastIndex; continue;
      }
      if (nm === name && !VOID[nm] && !m[4]) depth++;
    }
    return null;
  }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function escA(s) { return esc(s).replace(/"/g, "&quot;"); }
  /* list every marked text element and photo of a page: [{k:'t'|'i', id, s (tag start), te (tag end), name, inner, end, after, segs}] */
  function scan(html) {
    var out = [], re = / data-([ti])="([0-9a-f]{9})"/g, m, from = 0;
    while ((m = re.exec(html))) {
      if (m.index < from && m[1] === "t") continue;
      var s = html.lastIndexOf("<", m.index), te = html.indexOf(">", m.index) + 1;
      var name = html.slice(s + 1, s + 40).match(/^[a-zA-Z][\w:-]*/)[0].toLowerCase();
      if (m[1] === "i") { out.push({ k: "i", id: m[2], s: s, te: te, name: name, tag: html.slice(s, te) }); continue; }
      var el = element(html, te, name); if (!el) continue;
      out.push({ k: "t", id: m[2], s: s, te: te, name: name, inner: te, end: el.end, after: el.after, segs: el.segs });
      from = el.after;
    }
    return out;
  }
  function attr(tag, a) { var m = tag.match(new RegExp("\\s" + a + "=\"([^\"]*)\"")); return m ? m[1] : null; }
  function setAttr(tag, a, v) {
    var re = new RegExp("\\s" + a + "=\"[^\"]*\"");
    if (v === null) return tag.replace(re, "");
    if (re.test(tag)) return tag.replace(re, " " + a + "=\"" + escA(v) + "\"");
    return tag.replace(/\s*(\/?)>$/, " " + a + "=\"" + escA(v) + "\"$1>");
  }
  function imgTag(tag, o) {
    if (!o) return tag;
    if (o.src) { tag = setAttr(tag, "src", o.src); tag = setAttr(tag, "srcset", null); tag = setAttr(tag, "sizes", null);
      if (o.w && o.h) { tag = setAttr(tag, "width", String(o.w)); tag = setAttr(tag, "height", String(o.h)); } }
    if (typeof o.alt === "string") tag = setAttr(tag, "alt", o.alt);
    return tag;
  }
  function imgsIn(str, I) {
    return str.replace(/<img\b[^>]*\sdata-i="([0-9a-f]{9})"[^>]*>/g, function (t, id) { return I && I[id] ? imgTag(t, I[id]) : t; });
  }
  /* new inner HTML of a text element with its pieces replaced (values are plain text) */
  function innerWith(html, el, vals, I) {
    var out = "", pos = el.inner;
    for (var j = 0; j < el.segs.length; j++) {
      var sg = el.segs[j], raw = html.slice(sg[0], sg[1]);
      var lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0];
      out += html.slice(pos, sg[0]) + (vals && typeof vals[j] === "string" ? lead + esc(vals[j]) + trail : raw);
      pos = sg[1];
    }
    out += html.slice(pos, el.end);
    return imgsIn(out, I);
  }
  /* the whole page with the saved changes applied. D = {t:{id:[...]}, i:{id:{src,w,h,alt}}, seo:{path:{title,desc}}} */
  function apply(html, D, path) {
    if (!D) return html;
    var T = D.t || {}, I = D.i || {}, list = scan(html), out = "", pos = 0;
    for (var k = 0; k < list.length; k++) {
      var e = list[k];
      if (e.k === "t") {
        var v = T[e.id];
        if (!v || v.length !== e.segs.length) continue;
        out += html.slice(pos, e.inner) + innerWith(html, e, v, I); pos = e.end;
      } else if (I[e.id]) {
        out += html.slice(pos, e.s) + imgTag(e.tag, I[e.id]); pos = e.te;
      }
    }
    out += html.slice(pos);
    var S = D.seo && D.seo[path];
    if (S) {
      if (S.title) {
        out = out.replace(/<title>[\s\S]*?<\/title>/, "<title>" + esc(S.title) + "</title>")
          .replace(/(<meta\s+(?:property|name)="(?:og:title|twitter:title)"\s+content=")[^"]*"/g, function (a, b) { return b + escA(S.title) + '"'; });
      }
      if (S.desc) {
        out = out.replace(/(<meta\s+(?:property|name)="(?:description|og:description|twitter:description)"\s+content=")[^"]*"/g, function (a, b) { return b + escA(S.desc) + '"'; });
      }
    }
    return out;
  }
  function decode(s) { // entities -> characters (no DOM needed)
    return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|laquo|raquo|ndash|mdash|hellip|middot|rsquo|lsquo|rdquo|ldquo|euro|copy);/gi, function (a, b) {
      var n = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", ndash: "–", mdash: "—", hellip: "…", middot: "·", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", euro: "€", copy: "©" }[b.toLowerCase()];
      if (n) return n;
      if (b[0] === "#") return String.fromCodePoint(b[1] === "x" || b[1] === "X" ? parseInt(b.slice(2), 16) : parseInt(b.slice(1), 10));
      return a;
    });
  }
  function pageKey(pathname) {
    var p = pathname.replace(/\/index\.html$/, "/").replace(/\.html$/, "");
    return p || "/";
  }
  return { scan: scan, element: element, apply: apply, innerWith: innerWith, imgTag: imgTag, attr: attr, decode: decode, esc: esc, pageKey: pageKey };
})();
/* /RL-CORE */

let cache = { t: 0, ids: [], d: null };
async function load() {
  if (Date.now() - cache.t < 8000) return cache;
  try {
    const st = getStore({ name: "gkika-content", consistency: "strong" });
    const [s0, c0] = await Promise.all([st.get("settings.json"), st.get("content.json")]);
    const s = s0 ? JSON.parse(s0) : {}, a = [];
    if (s.pxOn && /^\d{8,20}$/.test(s.px || "")) a.push("FB-" + s.px);
    if (s.gaOn && /^G-[A-Z0-9]{4,16}$/.test(s.ga || "")) a.push(s.ga);
    cache = { t: Date.now(), ids: a, d: c0 ? JSON.parse(c0) : null };
  } catch (e) { cache = { t: Date.now(), ids: cache.ids, d: cache.d }; }
  return cache;
}
function hasEdits(d) { return !!(d && ((d.t && Object.keys(d.t).length) || (d.i && Object.keys(d.i).length) || (d.seo && Object.keys(d.seo).length))); }

export default async (req, context) => {
  const url = new URL(req.url);
  const res = await context.next();
  if (!(res.headers.get("content-type") || "").includes("text/html")) return res;
  if (url.searchParams.has("rl-raw")) {
    const h = new Headers(res.headers); h.set("cache-control", "no-store"); h.set("x-robots-tag", "noindex");
    return new Response(res.body, { status: res.status, headers: h });
  }
  const c = await load();
  if (!c.ids.length && !hasEdits(c.d)) return res;
  const h = new Headers(res.headers); h.delete("content-length"); h.delete("etag"); h.set("cache-control", "public, max-age=0, must-revalidate");
  const orig = await res.text();
  let html = orig;
  try {
    if (c.ids.length) html = html.replace("window.ADVON_TRACKERS=[];", "window.ADVON_TRACKERS=" + JSON.stringify(c.ids) + ";");
    if (hasEdits(c.d)) html = RLC.apply(html, c.d, RLC.pageKey(url.pathname));
  } catch (e) { html = orig; }
  return new Response(html, { status: res.status, headers: h });
};
export const config = { path: "/*", excludedPath: ["/assets/*", "/api/*", "/admin.html", "/admin", "/*.xml", "/*.txt", "/*.ico", "/*.webmanifest", "/*.png", "/*.svg", "/*.jpg", "/*.jpeg", "/*.webp", "/*.woff2", "/index.backup*"] };
