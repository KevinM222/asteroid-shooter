// Cache-busting: version first-party script/css URLs in the HTML pages with the deploy's commit SHA.
// Runs as the Vercel build step (see vercel.json "buildCommand"). Local files in git stay unversioned.
// Each deploy gets new URLs, so a browser holding an older game.js/ui.js/ui.css/audio.js fetches the new one
// even if it ignores revalidation. No-op locally when no commit SHA is available.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const sha = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.ASSET_VERSION || "").trim();
if (!sha) { console.log("[stamp-assets] no commit SHA; leaving asset URLs unversioned"); process.exit(0); }
const v = sha.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12);
const assets = ["ui.css", "audio.js", "game.js", "ui.js", "profiles.js"];
const pages = ["index.html", "about.html"].filter((p) => existsSync(p));
for (const page of pages) {
  let html = readFileSync(page, "utf8");
  for (const a of assets) {
    const re = new RegExp('((?:src|href)=")/?' + a.replace(".", "\\.") + '(?:\\?v=[^"]*)?(")', "g");
    html = html.replace(re, (m, p1, p2, off) => {
      const slash = m.includes('"/') ? "/" : "";
      return p1 + slash + a + "?v=" + v + p2;
    });
  }
  writeFileSync(page, html);
  console.log("[stamp-assets]", page, "->", assets.map((a) => a + "?v=" + v).join(", "));
}
