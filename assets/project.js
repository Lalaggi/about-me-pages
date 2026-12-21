// Project detail page: renders the project's README.
// Expects globals PROJECT and (optionally) README_DATA defined by the page
// before this script. README_DATA is bundled at generation time; without
// it, the README is fetched live from GitLab (GitHub mirror as fallback).

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function stripHtml(s) {
  return s.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "");
}

function renderInline(text, blobBase) {
  const codeSpans = [];
  const links = [];
  const emphasize = s => s
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  // Protect code spans first so HTML stripping/escaping keeps their contents.
  let s = text.replace(/`([^`]+)`/g, (m, c) => {
    codeSpans.push(`<code>${escapeHtml(c)}</code>`);
    return `\u0000C${codeSpans.length - 1}\u0000`;
  });
  s = escapeHtml(stripHtml(s));
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "");
  s = s.replace(/\[\s*\]\([^)]*\)/g, "");
  // Protect links next so emphasis rules cannot mangle generated attributes.
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    let href = url;
    if (!/^(https?:\/\/|mailto:)/i.test(url)) {
      href = url.startsWith("#")
        ? blobBase.replace(/\/-\/(blob|raw)\/[^/]+.*$/, "") + url
        : `${blobBase}/${url.replace(/^\.\//, "").replace(/^\//, "")}`;
    }
    links.push(`<a href="${href}" target="_blank" rel="noopener noreferrer">${emphasize(label)}</a>`);
    return `\u0000L${links.length - 1}\u0000`;
  });
  s = emphasize(s);
  s = s.replace(/\u0000L(\d+)\u0000/g, (m, i) => links[+i]);
  s = s.replace(/\u0000C(\d+)\u0000/g, (m, i) => codeSpans[+i]);
  return s;
}

function renderMarkdown(md, blobBase) {
  const lines = md.split(/\r?\n/);
  const isSep = l => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes("-");
  const cells = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (/^```/.test(trimmed)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) buf.push(lines[i++]);
      i++;
      html += `<pre><code>${escapeHtml(buf.join("\n"))}</code></pre>`;
      continue;
    }
    if (!trimmed) { i++; continue; }
    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      html += `<h${heading[1].length}>${renderInline(heading[2], blobBase)}</h${heading[1].length}>`;
      i++; continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { html += "<hr>"; i++; continue; }
    if (trimmed.startsWith("|") && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(trimmed);
      i += 2;
      let rows = "";
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows += `<tr>${cells(lines[i++]).map(c => `<td>${renderInline(c, blobBase)}</td>`).join("")}</tr>`;
      }
      html += `<table><thead><tr>${head.map(c => `<th>${renderInline(c, blobBase)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
      continue;
    }
    if (trimmed.startsWith(">")) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) buf.push(lines[i++].trim().replace(/^>\s?/, ""));
      html += `<blockquote><p>${renderInline(buf.join(" "), blobBase)}</p></blockquote>`;
      continue;
    }
    if (/^[-*+]\s+/.test(trimmed) || /^\d+[.)]\s+/.test(trimmed)) {
      const ordered = /^\d+[.)]\s+/.test(trimmed);
      const tag = ordered ? "ol" : "ul";
      let items = "";
      while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*+]\s+/).test(lines[i])) {
        const item = lines[i++].trim().replace(/^([-*+]|\d+[.)])\s+/, "").replace(/^\[[ xX]\]\s+/, "");
        items += `<li>${renderInline(item, blobBase)}</li>`;
      }
      html += `<${tag}>${items}</${tag}>`;
      continue;
    }
    const buf = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t || /^#{1,6}\s+/.test(t) || /^```/.test(t) || t.startsWith(">") || /^[-*+]\s+/.test(t) || /^\d+[.)]\s+/.test(t) || /^(-{3,}|\*{3,})$/.test(t) || (t.startsWith("|") && i + 1 < lines.length && isSep(lines[i + 1]))) break;
      buf.push(lines[i++]);
    }
    const para = buf.join(" ").trim();
    const rendered = renderInline(para, blobBase);
    if (rendered.trim()) html += `<p>${rendered}</p>`;
  }
  return html || "<p>No readable content.</p>";
}

const readmeCache = new Map();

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

async function fetchReadme(p) {
  if (readmeCache.has(p.name)) return readmeCache.get(p.name);
  const slug = slugOf(p.url);
  const enc = encodeURIComponent(`Lalaggi/${slug}`);
  const files = ["README.md", "readme.md", "README.MD", "README.txt", "readme.txt"];
  const branches = [];
  try {
    const meta = await (await fetch(`https://gitlab.com/api/v4/projects/${enc}`)).json();
    if (meta && meta.default_branch) branches.push(meta.default_branch);
  } catch {}
  for (const b of ["main", "master"]) if (!branches.includes(b)) branches.push(b);
  // GitLab's /-/raw/ URLs send no CORS header; the API files endpoint sends
  // Access-Control-Allow-Origin: *, so fetch the README through the API.
  for (const branch of branches) {
    for (const file of files) {
      try {
        const url = `https://gitlab.com/api/v4/projects/${enc}/repository/files/${encodeURIComponent(file)}/raw?ref=${encodeURIComponent(branch)}`;
        const text = await fetchText(url);
        const result = {
          text: truncateReadme(text),
          blobBase: `https://gitlab.com/Lalaggi/${slug}/-/blob/${branch}`,
          sourceUrl: `https://gitlab.com/Lalaggi/${slug}/-/blob/${branch}/${file}`,
          sourceLabel: "View README on GitLab ↗",
        };
        readmeCache.set(p.name, result);
        return result;
      } catch {}
    }
  }
  if (p.github) {
    const ghSlug = slugOf(p.github);
    for (const branch of branches) {
      for (const file of ["README.md", "readme.md", "README.MD"]) {
        try {
          const text = await fetchText(`https://raw.githubusercontent.com/Lalaggi/${ghSlug}/${branch}/${file}`);
          // GitLab is the primary forge; even when text comes from the
          // GitHub mirror, links/labels point at GitLab.
          const result = {
            text: truncateReadme(text),
            blobBase: `https://gitlab.com/Lalaggi/${slug}/-/blob/${branch}`,
            sourceUrl: `https://gitlab.com/Lalaggi/${slug}/-/blob/${branch}/${file}`,
            sourceLabel: "View README on GitLab ↗",
          };
          readmeCache.set(p.name, result);
          return result;
        } catch {}
      }
    }
  }
  readmeCache.set(p.name, null);
  return null;
}

const readmeContent = document.getElementById("readme-content");
const readmeSource = document.getElementById("readme-source");

function showFallback() {
  readmeContent.textContent = "";
  const intro = document.createElement("p");
  intro.textContent = PROJECT.desc;
  const note = document.createElement("p");
  note.textContent = "No README could be loaded — use the link below to view this project on GitLab.";
  readmeContent.append(intro, note);
}

function showReadme(result) {
  readmeContent.innerHTML = renderMarkdown(result.text, result.blobBase);
  readmeSource.href = result.sourceUrl;
  readmeSource.textContent = result.sourceLabel || "View README on GitLab ↗";
}

// Pages generated by tools/generate-project-pages.mjs bundle the README
// inline (README_DATA) so it renders instantly with no runtime fetch.
// The live fetch below is only a fallback for pages generated without one.
const embedded = typeof README_DATA !== "undefined" ? README_DATA : null;
if (embedded && embedded.text) {
  showReadme(embedded);
} else {
  (async () => {
    try {
      const result = await fetchReadme(PROJECT);
      if (result) showReadme(result);
      else showFallback();
    } catch {
      showFallback();
    }
  })();
}

document.getElementById("year").textContent = new Date().getFullYear();
