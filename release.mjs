// 发版第二步（第一步是 发版.bat 打三端包）：把 release/ 里的三端包传上 GitHub Release，再改 latest.json 和 README 的下载链接、推到 main。
//
// 顺序有讲究：先建 Release、传好附件，再推 latest.json。客户端会核对 GitHub 正式 Release 和 main 上的 latest.json，
// 版本更新就提示下载 releases/download/v<版本>/<文件名>——清单先上去、附件还没传完的话，这期间点更新会 404。
//
// 用法：node release.mjs --check      只查代码状态（发版.bat 打包前先跑这个，免得白打）
//       node release.mjs              建 Release（要装 GitHub CLI 并登录：gh auth login），再推清单
//       node release.mjs --manifest   Release 已经在网页上手动建好、三个文件也传了：只改清单和 README、推 main
// 更新说明：docs/RELEASE_<版本>.md。第一行「# 标题」是 Release 的标题，下一行「> 一句话」写进 latest.json，其余是正文；
// 正文后面自动补三个文件的 SHA-256。
import { createHash } from 'node:crypto';
import { verifyRelease } from './scripts/release-assets.mjs';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const REPO = 'shihshdh/ebook';
const manifestOnly = process.argv.includes('--manifest');
const fail = (msg) => { console.error('\n✗ ' + msg); process.exit(1); };
const run = (cmd, args, opts = {}) => String(execFileSync(cmd, args, { encoding: 'utf8', stdio: opts.quiet ? 'pipe' : ['ignore', 'pipe', 'inherit'], ...opts }) ?? '').trim();

const VER = JSON.parse(readFileSync('package.json', 'utf8')).version;
const EXE = `EBOOK_${VER}_x64-setup.exe`, APK = `EBOOK_${VER}.apk`, IPA = `EBOOK_${VER}_ios-unsigned.ipa`;
const TAG = `v${VER}`;
console.log(`EBOOK ${VER}`);

// 1. 代码状态：在 main 上、工作区干净、和 GitHub 上的 main 一致（打出来的包就是 GitHub 上这份代码）
const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
if (branch !== 'main') fail(`当前在分支 ${branch}，要在 main 上发版`);
const dirty = run('git', ['status', '--porcelain', '--untracked-files=no']);
if (dirty) fail(`工作区有没提交的改动（这些改动会被打进包里）：\n${dirty}\n先提交或 git stash，再重新打包`);
run('git', ['fetch', 'origin', 'main'], { quiet: true });
if (run('git', ['rev-parse', 'HEAD']) !== run('git', ['rev-parse', 'origin/main'])) fail('本地 main 和 GitHub 上的 main 不一致：先 git pull / git push，再重新打包');
for (const [f, v] of [['src-tauri/tauri.conf.json', JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).version],
  ['src-tauri/Cargo.toml', /^version = "(.+)"/m.exec(readFileSync('src-tauri/Cargo.toml', 'utf8'))?.[1]],
  ['android/app/build.gradle', /versionName "(.+)"/.exec(readFileSync('android/app/build.gradle', 'utf8'))?.[1]]]) {
  if (v !== VER) fail(`${f} 里的版本是 ${v}，package.json 是 ${VER}：四处版本号要一起改`);
}

if (!existsSync('android/keystore.properties')) fail('没有 android/keystore.properties：APK 不是正式签名，装不上去覆盖旧版，不能发');
if (!existsSync(`docs/RELEASE_${VER}.md`)) fail(`没有更新说明 docs/RELEASE_${VER}.md`);
if (process.argv.includes('--check')) { console.log('✓ 可以打包'); process.exit(0); }

// 2. 三端包：在 release/ 里、是这一版
// 文档和验收脚本补充不会改变已构建客户端；按最后一次产品/构建输入改动核对产物时间。
const headTime = +run('git', ['log', '-1', '--format=%ct', '--', 'package.json', 'package-lock.json', 'src', 'src-tauri', 'android', 'ios', 'public', 'capacitor.config.json', 'vite.config.js', 'scripts/build-ios.sh', 'scripts/ios-assets.mjs']) * 1000;
for (const f of [EXE, APK, IPA]) {
  if (!existsSync(`release/${f}`)) fail(`release/${f} 不存在：先跑 发版.bat 打包`);
  if (statSync(`release/${f}`).mtimeMs < headTime) fail(`release/${f} 比当前代码旧（是之前打的）：重新跑 发版.bat`);
}
const sha = (f) => new Promise((res, rej) => { const h = createHash('sha256'); createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
const sums = Object.fromEntries(await Promise.all([EXE, APK, IPA].map(async f => [f, await sha(`release/${f}`)])));
for (const [f, s] of Object.entries(sums)) console.log(`  ${s}  ${f}`);

// 3. 更新说明
const notesFile = `docs/RELEASE_${VER}.md`;
const lines = readFileSync(notesFile, 'utf8').replace(/\r/g, '').split('\n');
const title = lines.find(l => l.startsWith('# '))?.slice(2).trim();
const oneLine = lines.find(l => l.startsWith('> '))?.slice(2).trim();
if (!title || !oneLine) fail(`${notesFile} 要有「# 标题」和「> 一句话说明」两行`);
const body = lines.filter(l => !l.startsWith('# ') && !l.startsWith('> ')).join('\n').trim()
  + `\n\n## SHA-256\n\n\`\`\`text\n${sums[EXE]}  ${EXE}\n${sums[APK]}  ${APK}\n${sums[IPA]}  ${IPA}\n\`\`\`\n`;

// 4. GitHub Release（先建、传好附件）
writeFileSync('release/RELEASE_BODY.md', body);
const hasGh = (() => { try { run('gh', ['--version'], { quiet: true }); return true; } catch { return false; } })();
if (!manifestOnly) {
  if (!hasGh) fail(`没装 GitHub CLI（gh）。可以装上再来（winget install GitHub.cli，然后 gh auth login），
  或者在网页上手动建：https://github.com/${REPO}/releases/new
    Tag：${TAG}（目标 main）  标题：${title}
    正文：release/RELEASE_BODY.md（已经写好）  附件：release/${EXE}、release/${APK}、release/${IPA}
  建好以后跑 node release.mjs --manifest 推清单`);
  let exists = false;
  try { run('gh', ['release', 'view', TAG, '--repo', REPO], { quiet: true }); exists = true; } catch {}
  if (exists) fail(`GitHub 上已经有 ${TAG} 了。要重传附件：gh release upload ${TAG} release/${EXE} release/${APK} release/${IPA} --clobber --repo ${REPO}，再跑 node release.mjs --manifest`);
  console.log(`\n建 Release ${TAG}，上传三个文件（几十 MB，要一会儿）…`);
  run('gh', ['release', 'create', TAG, `release/${EXE}`, `release/${APK}`, `release/${IPA}`, '--repo', REPO, '--target', 'main', '--title', title, '--notes-file', 'release/RELEASE_BODY.md'], { stdio: 'inherit' });
}

// 5. 发布前逐个核对 GitHub 返回的 SHA-256，避免通知指向缺失或损坏的包。
try {
  const endpoint = 'repos/' + REPO + '/releases/tags/' + TAG;
  let release;
  if (hasGh) {
    release = JSON.parse(run('gh', ['api', endpoint], { quiet: true }));
  } else {
    const response = await fetch('https://api.github.com/' + endpoint, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('GitHub HTTP ' + response.status);
    release = await response.json();
  }
  verifyRelease(release, TAG, sums);
} catch (e) {
  fail('无法核实正式版安装包，请核对后运行 node release.mjs --manifest。' + e.message);
}
const manifest = { version: VER, notes: oneLine, windows: { file: EXE, sha256: sums[EXE] }, android: { file: APK, sha256: sums[APK] }, ios: { file: IPA, sha256: sums[IPA], unsigned: true } };
writeFileSync('latest.json', JSON.stringify(manifest, null, 2) + '\n');
const readme = readFileSync('README.md', 'utf8');
const nextReadme = readme
  .replace(/\[EBOOK_[\d.]+_ios-unsigned\.ipa\]\(https:\/\/github\.com\/[^)]+\)/, `[${IPA}](https://github.com/${REPO}/releases/download/${TAG}/${IPA})`)
  .replace(/\[EBOOK_[\d.]+_x64-setup\.exe\]\(https:\/\/github\.com\/[^)]+\)/, `[${EXE}](https://github.com/${REPO}/releases/download/${TAG}/${EXE})`)
  .replace(/\[EBOOK_[\d.]+\.apk\]\(https:\/\/github\.com\/[^)]+\)/, `[${APK}](https://github.com/${REPO}/releases/download/${TAG}/${APK})`);
if (nextReadme === readme) console.log('（README 里没找到下载链接，没改）');
writeFileSync('README.md', nextReadme);
run('git', ['add', 'latest.json', 'README.md']);
run('git', ['commit', '-q', '-m', `发布 EBOOK ${VER}：更新下载链接与安装包校验`]);
run('git', ['push', 'origin', 'main'], { stdio: 'inherit' });
console.log(`\n✓ 发好了：https://github.com/${REPO}/releases/tag/${TAG}\n  新版清单已发布。客户端下次检查时将提示更新到 ${VER}`);
