// Generates one static page per project (e.g. AnyLyrics/index.html)
// from the shared template below and the data in assets/projects.js.
// Also fetches each project's README at generation time and embeds it
// in the page, so project pages render instantly with no runtime fetch.
// Run from the repo root after editing assets/projects.js (needs network):
//   node tools/generate-project-pages.mjs
// Generated pages are committed as-is; do not edit them by hand.
// Re-run this periodically (or after README changes) to refresh bundled READMEs.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, "assets/projects.js"), "utf8"), sandbox);
const projects = sandbox.window.PROJECTS;
if (!Array.isArray(projects)) throw new Error("assets/projects.js did not define PROJECTS");

const escHtml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = s => escHtml(s).replace(/"/g, "&quot;");

const hosts = [
  { key: "url", label: "GitLab", icon: "gitlab.svg" },
  { key: "github", label: "GitHub", icon: "github.svg" },
  { key: "codeberg", label: "Codeberg", icon: "codeberg.svg" },
];

function hostButtons(p) {
  return hosts
    .filter(h => p[h.key])
    .map(h => `        <a class="link-btn" href="${escAttr(p[h.key])}" target="_blank" rel="noopener"><img class="link-icon" src="../assets/${h.icon}" alt="" aria-hidden="true" width="19" height="18" />${h.label}</a>`)
    .join("\n");
}

function statusLine(p) {
  const parts = [];
  if (p.flagship) parts.push(`<img src="../assets/star.svg" alt="" aria-hidden="true" /> Featured project`);
  if (p.archived) parts.push(`<img src="../assets/archive.svg" alt="" aria-hidden="true" /> Archived — unmaintained, kept for reference`);
  if (p.paused) parts.push(`<img src="../assets/pause.svg" alt="" aria-hidden="true" /> Paused — on break, will continue later`);
  return parts.length ? `      <p class="project-status">${parts.join(" · ")}</p>\n` : "";
}

function page(p, readmeData) {
  const projectJson = JSON.stringify(p).replace(/</g, "\\u003c");
  const readmeJson = readmeData ? JSON.stringify(readmeData).replace(/</g, "\\u003c") : "null";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(p.name)} — Ellie (Lalaggi)</title>
  <meta name="description" content="${escAttr(p.desc)}" />
  <link rel="icon" href="../assets/favicon.svg" type="image/svg+xml" />
  <link rel="icon" href="../favicon.ico" sizes="32x32" />
  <link rel="apple-touch-icon" href="../assets/favicon.png" />
  <link rel="stylesheet" href="../assets/style.css" />
</head>
<body>
  <header class="project-hero">
    <nav class="project-nav" aria-label="Back to all projects">
      <a class="back-link" href="../">← All projects</a>
    </nav>
    <h1>${escHtml(p.name)}</h1>
    <nav class="links project-hosts" aria-label="Project links">
${hostButtons(p)}
    </nav>
${statusLine(p)}    <p class="project-desc">${escHtml(p.desc)}</p>
  </header>

  <main class="project-main">
    <section class="readme" aria-label="README">
      <div id="readme-content" class="readme-content">
        <p>Loading README…</p>
      </div>
      <p class="readme-foot">
        <a id="readme-source" href="${escAttr(p.url)}" target="_blank" rel="noopener">View README</a>
      </p>
    </section>
  </main>

  <footer>
    <p>Built with static HTML &amp; CSS · Hosted on Cloudflare Pages · © <span id="year"></span> Ellie (Lalaggi)</p>
    <br>
    <p>Proud Transgender Woman 🩵🩷🤍🩷🩵</p>
  </footer>

  <script>const PROJECT = ${projectJson};</script>
  <script>const README_DATA = ${readmeJson};</script>
  <script src="../assets/project.js"></script>
</body>
</html>
`;
}

function slugOf(u) {
  try { return decodeURIComponent(new URL(u).pathname.split("/").filter(Boolean).pop()); }
  catch { return ""; }
}

function truncateReadme(text) {
  if (text.length <= 40000) return text;
  const cut = text.lastIndexOf("\n", 40000);
  return text.slice(0, cut > 0 ? cut : 40000) + "\n\n…(README truncated)";
}

async function fetchText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

// GitLab is the primary forge: bundles always link back to the GitLab
// README, even if the text happened to be fetched from the GitHub mirror.
async function fetchReadme(p) {
  const slug = slugOf(p.url);
  const enc = encodeURIComponent(`Lalaggi/${slug}`);
  const files = ["README.md", "readme.md", "README.MD", "README.txt", "readme.txt"];
  const branches = [];
  try {
    const meta = await (await fetch(`https://gitlab.com/api/v4/projects/${enc}`)).json();
    if (meta && meta.default_branch) branches.push(meta.default_branch);
  } catch {}
  for (const b of ["main", "master"]) if (!branches.includes(b)) branches.push(b);
  for (const branch of branches) {
    for (const file of files) {
      try {
        const url = `https://gitlab.com/api/v4/projects/${enc}/repository/files/${encodeURIComponent(file)}/raw?ref=${encodeURIComponent(branch)}`;
        const text = await fetchText(url);
        return {
          text: truncateReadme(text),
          blobBase: `https://gitlab.com/Lalaggi/${slug}/-/blob/${branch}`,
          sourceUrl: `https://gitlab.com/Lalaggi/${slug}/-/blob/${branch}/${file}`,
          sourceLabel: "View README on GitLab ↗",
        };
      } catch {}
    }
  }
  if (p.github) {
    const ghSlug = slugOf(p.github);
    const ghBranches = [...branches];
    try {
      const meta = await (await fetch(`https://api.github.com/repos/Lalaggi/${ghSlug}`)).json();
      if (meta && meta.default_branch && !ghBranches.includes(meta.default_branch)) ghBranches.unshift(meta.default_branch);
    } catch {}
    for (const branch of ghBranches) {
      for (const file of ["README.md", "readme.md", "README.MD"]) {
        try {
          const text = await fetchText(`https://raw.githubusercontent.com/Lalaggi/${ghSlug}/${branch}/${file}`);
          return {
            text: truncateReadme(text),
            blobBase: `https://gitlab.com/Lalaggi/${slug}/-/blob/${branch}`,
            sourceUrl: `https://gitlab.com/Lalaggi/${slug}/-/blob/${branch}/${file}`,
            sourceLabel: "View README on GitLab ↗",
          };
        } catch {}
      }
    }
  }
  return null;
}

for (const p of projects) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p.name)) throw new Error(`Unsafe page slug for project: ${p.name}`);
}

let done = 0;
async function worker() {
  while (done < projects.length) {
    const p = projects[done++];
    let readmeData = null;
    try {
      readmeData = await fetchReadme(p);
    } catch {}
    const dir = path.join(root, p.name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), page(p, readmeData));
    console.log(`[${done}/${projects.length}] ${p.name}: ${readmeData ? "README bundled" : "no README fetched (runtime fallback)"}`);
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
console.log(`Generated ${projects.length} project pages.`);
