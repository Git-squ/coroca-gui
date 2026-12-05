#!/usr/bin/env node
/**
 * ビルド出力のデプロイ前チェック。Cloudflare Pages(Freeプラン)の上限を超えていたら、デプロイの前に分かりやすく止める。
 *   ・1サイトあたり 20,000 ファイルまで / 1ファイル 25 MiB まで
 *   ・_headers の書式の最低限の確認(ルール数 100 まで、1行 2,000 文字まで)
 * 使い方: node coroca/hosting/check-build.mjs <ビルドのフォルダ> [--max-files 20000] [--max-file-mib 25]
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--')) || 'build';
const opt = (name, def) => {
    const i = args.indexOf(name);
    return i >= 0 ? Number(args[i + 1]) : def;
};
const MAX_FILES = opt('--max-files', 20000);
const MAX_MIB = opt('--max-file-mib', 25);

if (!fs.existsSync(dir)) {
    console.error(`ERROR: ${dir} がありません(ビルドが出力されていない?)`);
    process.exit(2);
}

let files = 0;
let total = 0;
const big = [];
const byTop = {};
(function walk(d) {
    for (const ent of fs.readdirSync(d, {withFileTypes: true})) {
        const p = path.join(d, ent.name);
        if (ent.isDirectory()) walk(p);
        else {
            const size = fs.statSync(p).size;
            files++;
            total += size;
            const top = path.relative(dir, p).split(path.sep)[0];
            byTop[top] = byTop[top] || {files: 0, bytes: 0};
            byTop[top].files++;
            byTop[top].bytes += size;
            if (size > MAX_MIB * 1024 * 1024) big.push({p: path.relative(dir, p), size});
        }
    }
})(dir);

const mib = (n) => (n / 1048576).toFixed(1) + ' MiB';
const problems = [];
if (files > MAX_FILES) problems.push(`ファイル数が上限を超えています: ${files} > ${MAX_FILES}`);
for (const b of big) problems.push(`${MAX_MIB} MiB を超えるファイル: ${b.p} (${mib(b.size)})`);

const hp = path.join(dir, '_headers');
if (fs.existsSync(hp)) {
    const lines = fs.readFileSync(hp, 'utf8').split('\n');
    const rules = lines.filter((l) => l.trim() && !l.startsWith('#') && !/^\s/.test(l)).length;
    if (rules > 100) problems.push(`_headers のルールが多すぎます: ${rules} > 100`);
    if (lines.some((l) => l.length > 2000)) problems.push('_headers に 2,000 文字を超える行があります');
} else {
    console.log('(メモ) build/_headers はありません');
}

const top = Object.entries(byTop).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 8);
const report = [
    '### デプロイ前チェック',
    '',
    `- ファイル数: ${files} / ${MAX_FILES}(Cloudflare Pages Free の上限)`,
    `- 合計サイズ: ${mib(total)}`,
    `- 最大のファイル: ${big.length ? '上限超えあり' : `25 MiB 以内`}`,
    '- 容量の大きいフォルダ: ' + top.map(([k, v]) => `\`${k}\` ${mib(v.bytes)}(${v.files}件)`).join(' / '),
    '',
    problems.length ? '**NG**\n' + problems.map((p) => `- ${p}`).join('\n') : '**OK**'
].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n');
process.exit(problems.length ? 1 : 0);
