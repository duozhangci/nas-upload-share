const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const cookieParser = require('cookie-parser');

const app = express();
const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.PASSWORD || 'admin123';
const BASE_DIR = process.env.BASE_DIR || path.join(__dirname, 'uploads');
const SHARE_SECRET = crypto.randomBytes(32).toString('hex');

// Middleware
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Auth middleware
function auth(req, res, next) {
  const authHeader = req.headers['authorization'];
  if (!authHeader) return authChallenge(res);
  const [user, pwd] = Buffer.from(authHeader.slice(6), 'base64').toString().split(':');
  if (user === 'admin' && pwd === PASSWORD) return next();
  return authChallenge(res);
}

function authChallenge(res) {
  res.set('WWW-Authenticate', 'Basic realm="NAS Upload"');
  res.status(401).send('<html><head><title>401 Authorization Required</title></head><body><center><h1>401 Authorization Required</h1></center><hr><center>nginx</center></body></html>');
}

// Multer config
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, BASE_DIR),
  filename: (req, file, cb) => cb(null, Buffer.from(file.originalname, 'latin1').toString('utf8'))
});
const upload = multer({ storage });

// Utils
function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function getDirContents(dirPath, basePath) {
  if (!fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath).map(name => {
    const fullPath = path.join(dirPath, name);
    const stats = fs.statSync(fullPath);
    const relPath = path.relative(basePath, fullPath);
    return {
      name,
      type: stats.isDirectory() ? 'folder' : 'file',
      size: stats.isDirectory() ? null : stats.size,
      path: relPath.replace(/\\/g, '/')
    };
  });
}

function formatSize(bytes) {
  if (bytes === null) return '-';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(2) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function genShareId(name) {
  const meta = `${name}:${Date.now()}:${SHARE_SECRET}`;
  const token = crypto.createHmac('sha256', SHARE_SECRET).update(meta).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  const encoded = Buffer.from(name).toString('base64url');
  return `${encoded}.${token}`;
}

function verifyShare(token) {
  try {
    const [encoded, providedToken] = token.split('.');
    const name = Buffer.from(encoded, 'base64url').toString();
    const meta = `${name}:${Date.now()}:${SHARE_SECRET}`;
    const expectedToken = crypto.createHmac('sha256', SHARE_SECRET).update(meta).digest('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    return { valid: true, name };
  } catch { return { valid: false }; }
}

// ========== ROUTES ==========

// Main page
app.get('/', auth, (req, res) => {
  const currentDir = path.join(BASE_DIR, (req.query.dir || '').replace(/\.\./g, ''));
  ensureDir(currentDir);
  const files = getDirContents(currentDir, BASE_DIR);
  const crumbs = (req.query.dir || '').split('/').filter(Boolean);
  const relPath = req.query.dir || '';
  const uploadDir = req.query.dir || '';
  res.send(renderMain({ files, crumbs, relPath, uploadDir }));
});

// Upload entry page
app.get('/entry/', auth, (req, res) => {
  const currentDir = req.query.dir || '';
  const files = getDirContents(path.join(BASE_DIR, currentDir), BASE_DIR);
  const folders = files.filter(f => f.type === 'folder');
  const filesCount = files.filter(f => f.type === 'file').length;
  res.send(renderEntry({ currentDir, folders, filesCount }));
});

// Upload action
app.post('/', auth, upload.array('files'), (req, res) => {
  const { action, current_dir = '' } = req.body;
  const targetDir = path.join(BASE_DIR, current_dir.replace(/\.\./g, ''));
  ensureDir(targetDir);
  if (action === 'upload') {
    res.redirect('back');
  } else if (action === 'mkdir') {
    const { folder_name } = req.body;
    if (folder_name) {
      const fullPath = path.join(targetDir, folder_name.replace(/\.\./g, ''));
      ensureDir(fullPath);
    }
    res.redirect('back');
  } else if (action === 'delete') {
    const { path: delPath } = req.body;
    const fullPath = path.join(BASE_DIR, delPath.replace(/\.\./g, ''));
    if (fs.existsSync(fullPath)) {
      fs.rmSync(fullPath, { recursive: true });
    }
    res.redirect('back');
  } else if (action === 'create_share') {
    const { path: sharePath } = req.body;
    const shareId = genShareId(sharePath);
    res.redirect(`/share/file/${shareId}`);
  } else {
    res.redirect('back');
  }
});

// Download (auth required)
app.get('/download', auth, (req, res) => {
  const filePath = path.join(BASE_DIR, (req.query.download || '').replace(/\.\./g, ''));
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return res.status(404).send('Not found');
  }
  res.download(filePath);
});

// Share - directory (no auth)
app.get('/share/dir/:token', (req, res) => {
  const { valid, name } = verifyShare(req.params.token);
  if (!valid) return res.status(404).send('Share link invalid or expired');
  const dirPath = path.join(BASE_DIR, name.replace(/\.\./g, ''));
  if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
    return res.status(404).send('Directory not found');
  }
  const files = getDirContents(dirPath, BASE_DIR);
  const crumbs = [{ name: '共享根目录', path: '' }, { name: path.basename(name), path: name }];
  res.send(renderShareDir({ files, crumbs, shareToken: req.params.token, name }));
});

// Share - file (no auth)
app.get('/share/file/:token', (req, res) => {
  const { valid, name } = verifyShare(req.params.token);
  if (!valid) return res.status(404).send('Share link invalid or expired');
  const filePath = path.join(BASE_DIR, name.replace(/\.\./g, ''));
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return res.status(404).send('File not found');
  }
  res.download(filePath);
});

// ========== TEMPLATES ==========

function renderMain({ files, crumbs, relPath, uploadDir }) {
  const crumbHtml = crumbs.map((c, i) =>
    `<a href="${i === 0 ? '/upload/' : '/upload/?dir=' + crumbs.slice(0, i+1).join('/')}">${c}</a>`
  ).join(' / ');
  const rows = files.map(f => `
    <tr>
      <td>${f.type === 'folder' ? `<a href="/upload/?dir=${f.path}">${f.name}</a>` : f.name}</td>
      <td><span class="badge">${f.type === 'folder' ? '文件夹' : '文件'}</span></td>
      <td>${formatSize(f.size)}</td>
      <td><code>/${f.path}</code></td>
      <td><div class="actions">
        ${f.type === 'file' ? `<a href="/upload/?download=${f.path}" target="_blank">文件链接</a>` : ''}
        <a href="/upload/share/file/${genShareId(f.path)}" target="_blank">外部文件链接</a>
        <form method="post">
          <input type="hidden" name="action" value="delete">
          <input type="hidden" name="path" value="${f.path}">
          <input type="hidden" name="current_dir" value="${uploadDir}">
          <button type="submit" class="danger small">删除</button>
        </form>
      </div></td>
    </tr>`).join('');
  return `<!doctype html>
<html lang='zh-CN'><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NAS 文件上传</title><style>${CSS}</style>
<body><div class="wrap">
<div class="card"><h1>NAS 文件上传</h1>
<div class="muted">上传目录根路径：<code>/data</code></div>
<div class="crumbs"><a href="/upload/">根目录</a>/ ${crumbHtml}</div>
<div class="pill-row" style="margin-top:12px"><a class="pill" href="/upload/entry/">打开快捷入口</a></div>
<div class="grid"><form method="post" enctype="multipart/form-data">
<input type="hidden" name="action" value="upload"><input type="hidden" name="current_dir" value="${uploadDir}">
<div class="field"><label>当前上传目录</label><input type="text" value="/${uploadDir}" readonly></div>
<div class="drop"><div>选择一个或多个文件后上传到当前文件夹</div>
<input type="file" name="files" multiple required><button type="submit">上传到当前目录</button></div>
</form><form method="post">
<input type="hidden" name="action" value="mkdir"><input type="hidden" name="current_dir" value="${uploadDir}">
<div class="field"><label>在当前目录中创建文件夹（支持多级）</label>
<input type="text" name="folder_name" placeholder="例如：客户A/合同"></div>
<button type="submit">创建文件夹</button></form></div></div>
<div class="card"><h2>当前内容</h2>
<div class="muted">文件和文件夹都可生成免登录外部分享链接。</div>
<div class="table-wrap"><table><thead><tr><th>名称</th><th>类型</th><th>大小</th><th>路径</th><th style="text-align:right">操作</th></tr></thead>
<tbody><tr><td><a href="/upload/">..</a></td><td><span class="badge">返回上级</span></td><td>-</td><td><code>/</code></td><td><div class="actions"><a href="/upload/">打开</a></div></td></tr>
${rows}</tbody></table></div></div></div></body></html>`;
}

function renderEntry({ currentDir, folders, filesCount }) {
  const folderCards = folders.map(f => `
    <a class="quick-card" href="/upload/entry/?dir=${f.path}">
      <div class="entry-title">${f.name}</div><div class="entry-meta">进入目录 /${f.path}</div>
    </a>`).join('');
  const folderCount = folders.length;
  const totalSize = folders.reduce((acc, f) => acc + (f.size || 0), 0);
  return `<!doctype html>
<html lang='zh-CN'><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NAS 快捷入口</title><style>${CSS}</style>
<body><div class="wrap">
<div class="card hero"><div class="hero-main">
<div class="pill-row"><span class="pill">飞书友好入口</span><span class="pill">桌面 / 手机自适应</span><span class="pill">路径导航</span></div>
<div class="hero-title">NAS 快捷入口</div>
<div class="hero-sub">把上传、浏览、建文件夹、分享整合到一个入口里。手机上适合做快速上传和跳转，电脑上适合继续浏览与分享。</div>
<div class="crumbs"><a href="/upload/entry/">首页</a></div>
<div class="cta-row"><a class="cta" href="/upload/">进入上传工作台</a><a class="cta secondary" href="/upload/entry/">返回上一层入口</a></div>
</div><div><div class="info-list">
<div class="info-item"><strong>当前目录</strong><div class="entry-meta"><code>/${currentDir}</code></div></div>
<div class="info-item"><strong>${folderCount}</strong><div class="entry-meta">个文件夹</div></div>
<div class="info-item"><strong>${filesCount}</strong><div class="entry-meta">个文件</div></div>
<div class="info-item"><strong>${formatSize(totalSize)}</strong><div class="entry-meta">当前层文件总大小</div></div>
</div></div></div>
<div class="entry-actions">
<a class="entry-card" href="/upload/"><div class="entry-icon">⬆️</div><div class="entry-title">立即上传</div>
<div class="entry-desc">进入当前目录上传一个或多个文件</div><div class="entry-meta">目标目录：/${currentDir}</div></a>
<a class="entry-card" href="/upload/"><div class="entry-icon">🗂️</div><div class="entry-title">浏览当前目录</div>
<div class="entry-desc">查看当前目录内容、删除文件、生成外部链接</div><div class="entry-meta">查看根目录</div></a>
<a class="entry-card" href="/upload/"><div class="entry-icon">📁</div><div class="entry-title">新建文件夹</div>
<div class="entry-desc">进入上传页后可在当前目录直接创建多级文件夹</div><div class="entry-meta">支持 客户A/合同 这种路径</div></a>
<a class="entry-card" href="/upload/"><div class="entry-icon">🔗</div><div class="entry-title">共享当前目录</div>
<div class="entry-desc">把当前目录生成免登录外部浏览链接</div><div class="entry-meta">当前目录为空时请先进入目标文件夹</div></a>
</div>
<div class="card"><h2>常用目录 / 文件</h2>
<div class="muted">优先展示根目录下的常用入口，手机上点一下就能继续操作。</div>
<div class="entry-quick">${folderCards}</div></div>
</div></body></html>`;
}

function renderShareDir({ files, crumbs, shareToken, name }) {
  const crumbHtml = crumbs.map((c, i) =>
    `<a href="${i === 0 ? '/upload/share/dir/' + shareToken : '#'}">${c.name}</a>`
  ).join(' / ');
  const rows = files.map(f => `
    <tr>
      <td>${f.name}</td>
      <td><span class="badge">${f.type === 'folder' ? '文件夹' : '文件'}</span></td>
      <td>${formatSize(f.size)}</td>
      <td><code>/${f.path}</code></td>
      <td><div class="actions">
        ${f.type === 'file' ? `<a href="/upload/share/file/${genShareId(f.path)}" target="_blank">打开文件</a>` : ''}
      </div></td>
    </tr>`).join('');
  const shareUrl = `https://${req?.get('host') || ''}/upload/share/dir/${shareToken}/`;
  return `<!doctype html>
<html lang='zh-CN'><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>共享文件夹</title><style>${CSS}</style>
<body><div class="wrap">
<div class="card"><h1>共享文件夹</h1>
<div class="muted">分享根目录：<code>/${crumbs[0]?.name}</code></div>
<div class="muted">当前目录：<code>/${name}</code></div>
<div class="muted">可直接转发整个页面链接给其他人：<code>${shareUrl}</code></div>
<div class="crumbs">${crumbHtml}</div></div>
<div class="card"><h2>文件列表</h2>
<div class="muted">打开文件夹可继续浏览，文件可直接打开。</div>
<div class="table-wrap"><table><thead><tr><th>名称</th><th>类型</th><th>大小</th><th>共享内路径</th><th style="text-align:right">操作</th></tr></thead>
<tbody>${rows}</tbody></table></div></div></div></body></html>`;
}

const CSS = `
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;background:linear-gradient(180deg,#0b1020 0%,#111935 100%);color:#eef2ff;margin:0;padding:24px}
.wrap{max-width:1120px;margin:0 auto}
.card{background:rgba(21,27,52,.92);border:1px solid #2a335f;border-radius:20px;padding:24px;box-shadow:0 10px 30px rgba(0,0,0,.25);margin-bottom:20px;backdrop-filter:blur(8px)}
h1,h2,h3{margin:0 0 10px;line-height:1.2}
.muted{color:#aeb8e6}
.hero{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(280px,.95fr);gap:18px;align-items:stretch}
.hero-main{display:flex;flex-direction:column;gap:14px}
.hero-title{font-size:clamp(28px,4vw,44px);font-weight:800;letter-spacing:.01em}
.hero-sub{font-size:15px;line-height:1.7;color:#c9d2ff;max-width:52ch}
.pill-row{display:flex;gap:10px;flex-wrap:wrap}
.pill{display:inline-flex;align-items:center;gap:6px;padding:8px 12px;border-radius:999px;background:#1d264d;border:1px solid #33407a;color:#dce4ff;font-size:13px}
.entry-actions,.entry-grid,.entry-quick{display:grid;gap:14px}
.entry-actions{grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.entry-grid{grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.entry-quick{grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.entry-card,.quick-card{display:flex;flex-direction:column;gap:10px;text-decoration:none;color:#eef2ff;background:linear-gradient(180deg,#18214a 0%,#111936 100%);border:1px solid #32407b;border-radius:18px;padding:18px;min-height:132px;box-sizing:border-box}
.quick-card{min-height:96px;justify-content:center}
.entry-card:hover,.quick-card:hover,a.cta:hover{transform:translateY(-1px);border-color:#7081ff;text-decoration:none}
.entry-icon{font-size:28px;line-height:1}
.entry-title{font-size:18px;font-weight:700}
.entry-desc{font-size:14px;line-height:1.6;color:#c9d2ff}
.entry-meta{font-size:12px;color:#9eabd9}
.cta-row{display:flex;gap:12px;flex-wrap:wrap}
.cta{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 18px;border-radius:14px;border:1px solid #4052a6;background:#6172f3;color:#fff;text-decoration:none;font-weight:700}
.cta.secondary{background:#16204a;color:#dfe6ff}
.info-list{display:grid;gap:12px}
.info-item{padding:14px 16px;border-radius:16px;background:#0f1530;border:1px solid #2b376d}
.drop{border:2px dashed #5b6bdc;border-radius:16px;padding:28px;text-align:center;background:#0f1530}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
.field{display:flex;flex-direction:column;gap:8px}
label{font-size:14px;color:#cfd6ff}
input[type=file]{display:block;margin:14px auto;max-width:100%;color:#eef2ff}
input[type=text],select{background:#0f1530;color:#eef2ff;border:1px solid #33407a;border-radius:10px;padding:10px 12px;font-size:15px;max-width:100%;box-sizing:border-box}
button{background:#6172f3;color:#fff;border:none;border-radius:12px;padding:10px 16px;font-size:15px;cursor:pointer;min-height:44px}
.danger{background:#c53b53}
.msg{padding:14px 16px;border-radius:12px;margin:16px 0}
.success{background:#12351f;color:#b7f7c9}
.error{background:#401818;color:#ffc4c4}
.table-wrap{width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
table{width:100%;border-collapse:collapse;min-width:680px}
th,td{padding:12px 10px;border-bottom:1px solid #2a335f;text-align:left;vertical-align:middle}
code{background:#0f1530;padding:3px 6px;border-radius:8px;color:#d2d9ff;word-break:break-all}
.badge{display:inline-block;padding:4px 8px;border-radius:999px;background:#24305f;color:#dbe2ff;font-size:12px}
.actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap}
a{color:#b8c2ff;text-decoration:none;transition:all .18s ease}
a:hover{text-decoration:underline}
.crumbs{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.small{font-size:13px}
@media(max-width:860px){.hero{grid-template-columns:1fr}.entry-actions,.entry-grid,.entry-quick,.grid{grid-template-columns:1fr}}
@media(max-width:720px){body{padding:12px}.wrap{max-width:100%}.card{padding:16px;border-radius:16px;margin-bottom:14px}.hero-title{font-size:30px}.hero-sub,.entry-desc{font-size:14px}.drop{padding:18px}.actions{justify-content:flex-start}.actions a,.actions form,.actions button{width:100%}.actions a,.actions button,.cta{display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:100%}table{min-width:620px}}
`;

ensureDir(BASE_DIR);
app.listen(PORT, () => console.log(`NAS Upload Share running on port ${PORT}`));
module.exports = app;
