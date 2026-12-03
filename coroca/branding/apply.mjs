#!/usr/bin/env node
/**
 * coroca ブランド適用スクリプト: TurboWarp(scratch-gui) → coroca
 *
 * リポジトリのルートで実行する:  node coroca/branding/apply.mjs [--dry-run]
 *
 *  ・既存ファイルは「完全一致の文字列置換」で編集する。見つからなければ失敗として報告する(黙って飛ばさない)
 *  ・何度実行しても二重に適用されない(冪等)。適用済みなら 'already' と報告する
 *  ・新規ファイルは coroca/branding/files/ からリポジトリへコピーする(アクセントテーマ・ロゴ・アイコン・manifest・privacy)
 *  ・{{APP_NAME}} {{REPO_URL}} {{FEEDBACK_URL}} はテキストファイル内で置換する
 *  ・TurboWarp の外部サービスのURL(extensions.turbowarp.org など)や @turbowarp/* の依存名は機能に必要なので変更しない
 *
 * 終了コード: 0 = 失敗なし / 1 = 必須の編集に失敗
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.cwd();
const FILES = path.join(HERE, 'files');
const DRY = process.argv.includes('--dry-run');

const SLUG = process.env.GITHUB_REPOSITORY || 'Git-squ/coroca-gui';
const VARS = {
    APP_NAME: 'coroca',
    REPO_URL: `https://github.com/${SLUG}`,
    FEEDBACK_URL: `https://github.com/${SLUG}/issues`
};
const {REPO_URL, FEEDBACK_URL} = VARS;

const results = [];
const record = (status, file, label, detail = '') => results.push({status, file, label, detail});
const countOf = (text, s) => (s === '' ? 0 : text.split(s).length - 1);
const lines = (...arr) => arr.join('\n') + '\n';

if (!fs.existsSync(path.join(ROOT, 'src/lib/brand.js'))) {
    console.error('ERROR: src/lib/brand.js がありません。scratch-gui(TurboWarp版)のリポジトリのルートで実行してください。');
    process.exit(2);
}

/**
 * 1ファイルに対する編集のまとめ。
 * op = { label, find, replace, applied?, count?, removal? }
 *   applied: これがファイル内にあれば「適用済み」(省略時は replace 全体)
 *   removal: true なら find が無い状態を「適用済み」とみなす(削除の冪等性)
 */
function edit(file, ops, {optional = false} = {}) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) {
        record(optional ? 'skipped' : 'FAILED', file, '(ファイル)', '見つかりません');
        return;
    }
    let text = fs.readFileSync(abs, 'utf8');
    const original = text;
    for (const op of ops) {
        const marker = op.removal ? null : (op.applied ?? op.replace);
        if (marker && text.includes(marker)) {
            record('already', file, op.label);
            continue;
        }
        const n = countOf(text, op.find);
        const expected = op.count ?? 1;
        if (n === 0 && op.removal) {
            record('already', file, op.label);
        } else if (n === 0) {
            record(optional ? 'skipped' : 'FAILED', file, op.label, '置換対象の文字列が見つかりません(上流が変更された?)');
        } else if (n !== expected) {
            record(optional ? 'skipped' : 'FAILED', file, op.label, `置換対象が ${n} 箇所あります(期待は ${expected})`);
        } else {
            text = text.split(op.find).join(op.replace);
            record('applied', file, op.label);
        }
    }
    if (text !== original && !DRY) fs.writeFileSync(abs, text);
}

/** 行単位の置換(巨大なJSONを整形し直さず、対象行だけ書き換える) */
function editLines(file, keys, from, to, label, {optional = false} = {}) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) {
        record(optional ? 'skipped' : 'FAILED', file, label, '見つかりません');
        return;
    }
    const src = fs.readFileSync(abs, 'utf8').split('\n');
    let changed = 0;
    let seen = 0;
    const out = src.map((line) => {
        if (!keys.some((k) => line.includes(`"${k}"`))) return line;
        seen++;
        if (!line.includes(from)) return line;
        changed++;
        return line.split(from).join(to);
    });
    if (seen === 0) record(optional ? 'skipped' : 'FAILED', file, label, '対象のキーが見つかりません');
    else if (changed === 0) record('already', file, label, `${seen}行`);
    else {
        record('applied', file, label, `${changed}行`);
        if (!DRY) fs.writeFileSync(abs, out.join('\n'));
    }
}

const TEXT_WITH_VARS = /\.(html|webmanifest|js|jsx|md)$/i;
function* walk(dir, rel = '') {
    for (const ent of fs.readdirSync(path.join(dir, rel), {withFileTypes: true})) {
        const r = path.join(rel, ent.name);
        if (ent.isDirectory()) yield* walk(dir, r);
        else yield r;
    }
}
function copyNewFiles() {
    for (const rel of walk(FILES)) {
        let data = fs.readFileSync(path.join(FILES, rel));
        if (TEXT_WITH_VARS.test(rel)) {
            let t = data.toString('utf8');
            for (const [k, v] of Object.entries(VARS)) t = t.split(`{{${k}}}`).join(v);
            data = Buffer.from(t, 'utf8');
        }
        const dst = path.join(ROOT, rel);
        if (fs.existsSync(dst) && Buffer.compare(fs.readFileSync(dst), data) === 0) {
            record('already', rel, '(新規/置換ファイル)');
            continue;
        }
        record('applied', rel, fs.existsSync(dst) ? '(ファイルを置き換え)' : '(ファイルを追加)');
        if (!DRY) {
            fs.mkdirSync(path.dirname(dst), {recursive: true});
            fs.writeFileSync(dst, data);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// 1. 新規・置換ファイル
copyNewFiles();

// 2. アプリ名とリンク先 (src/lib/brand.js を1か所の真実とする。APP_NAME は webpack・UI文言・クレジットが参照する)
edit('src/lib/brand.js', [{
    label: 'APP_NAME / REPO_URL / FEEDBACK_URL',
    find: "    APP_NAME: 'TurboWarp'",
    replace: lines(
        "    APP_NAME: 'coroca',",
        '    // 不具合の報告先と、配信しているもののソースコードの場所(GPL: ソースを提示できること)',
        `    REPO_URL: '${REPO_URL}',`,
        `    FEEDBACK_URL: '${FEEDBACK_URL}'`
    ).trimEnd(),
    applied: "APP_NAME: 'coroca'"
}]);

// 3. テーマ: coroca アクセントを登録し、既定にする
edit('src/lib/themes/index.js', [
    {
        label: 'accent/coroca を import',
        find: "import * as accentRainbow from './accent/rainbow';",
        replace: lines("import * as accentRainbow from './accent/rainbow';", "import * as accentCoroca from './accent/coroca';").trimEnd(),
        applied: 'accentCoroca from'
    },
    {
        label: 'ACCENT_COROCA 定数',
        find: "const ACCENT_PURPLE = 'purple';",
        replace: lines("const ACCENT_COROCA = 'coroca';", "const ACCENT_PURPLE = 'purple';").trimEnd(),
        applied: "const ACCENT_COROCA = 'coroca';"
    },
    {
        label: 'ACCENT_MAP に登録',
        find: lines('const ACCENT_MAP = {', '    [ACCENT_PURPLE]: accentPurple,').trimEnd(),
        replace: lines('const ACCENT_MAP = {', '    [ACCENT_COROCA]: accentCoroca,', '    [ACCENT_PURPLE]: accentPurple,').trimEnd(),
        applied: '[ACCENT_COROCA]: accentCoroca'
    },
    {
        label: '既定のアクセントを coroca に',
        find: 'const ACCENT_DEFAULT = ACCENT_RED;',
        replace: 'const ACCENT_DEFAULT = ACCENT_COROCA;'
    },
    {
        label: 'ACCENT_COROCA を export',
        find: lines('    ACCENT_RED,', '    ACCENT_PURPLE,').trimEnd(),
        replace: lines('    ACCENT_COROCA,', '    ACCENT_RED,', '    ACCENT_PURPLE,').trimEnd(),
        applied: lines('    ACCENT_COROCA,', '    ACCENT_RED,').trimEnd()
    }
]);

// 4. 設定メニューのアクセント選択肢に coroca を追加
edit('src/components/menu-bar/tw-theme-accent.jsx', [
    {
        label: 'ACCENT_COROCA を import',
        find: "import {ACCENT_BLUE, ACCENT_MAP, ACCENT_PURPLE, ACCENT_RED, ACCENT_RAINBOW, Theme} from '../../lib/themes/index.js';",
        replace: lines(
            'import {',
            '    ACCENT_BLUE,',
            '    ACCENT_COROCA,',
            '    ACCENT_MAP,',
            '    ACCENT_PURPLE,',
            '    ACCENT_RED,',
            '    ACCENT_RAINBOW,',
            '    Theme',
            "} from '../../lib/themes/index.js';"
        ).trimEnd(),
        applied: lines('    ACCENT_BLUE,', '    ACCENT_COROCA,').trimEnd()
    },
    {
        label: '選択肢のメッセージ',
        find: lines('const options = defineMessages({', '    [ACCENT_RED]: {').trimEnd(),
        replace: lines(
            'const options = defineMessages({',
            '    [ACCENT_COROCA]: {',
            "        defaultMessage: 'coroca',",
            "        description: 'Name of the coroca color scheme, used by coroca by default.',",
            "        id: 'tw.accent.coroca'",
            '    },',
            '    [ACCENT_RED]: {'
        ).trimEnd(),
        applied: "id: 'tw.accent.coroca'"
    }
]);

// 5. メニューバー: coroca のロゴを左端に(Scratch本家のロゴと同じ位置)、フィードバック先を coroca へ
edit('src/components/menu-bar/menu-bar.jsx', [
    {
        label: 'brand から FEEDBACK_URL を import',
        find: "import {APP_NAME} from '../../lib/brand.js';",
        replace: "import {APP_NAME, FEEDBACK_URL} from '../../lib/brand.js';"
    },
    {
        label: 'ロゴ画像を import',
        find: "import aboutIcon from './icon--about.svg';",
        replace: lines("import aboutIcon from './icon--about.svg';", "import corocaLogo from './coroca-logo.svg';").trimEnd(),
        applied: 'import corocaLogo from'
    },
    {
        label: 'メニューバー左端にロゴ要素を追加',
        find: lines('                <div className={styles.mainMenu}>', '                    <div className={styles.fileGroup}>').trimEnd(),
        replace: lines(
            '                <div className={styles.mainMenu}>',
            '                    {/* coroca: brand logo, placed where the Scratch logo sits in the original Scratch UI */}',
            '                    <div className={styles.menuBarItem}>',
            '                        <img',
            '                            alt={APP_NAME}',
            '                            className={styles.corocaLogo}',
            '                            draggable={false}',
            '                            src={corocaLogo}',
            '                        />',
            '                    </div>',
            '                    <div className={styles.fileGroup}>'
        ).trimEnd(),
        applied: 'styles.corocaLogo'
    },
    {
        label: 'フィードバックのリンク先(3か所)',
        find: 'href="https://scratch.mit.edu/users/GarboMuffin/#comments"',
        replace: 'href={FEEDBACK_URL}',
        count: 3
    },
    {
        label: '「高度な設定」ボタンのTurboWarpロゴ: import を削除',
        find: lines("import advancedIcon from './tw-advanced.svg';"),
        replace: '',
        removal: true
    },
    {
        label: '「高度な設定」ボタンのTurboWarpロゴ(<img>)を削除し、ラベルは狭い幅でも畳まれないように',
        find: lines(
            '                                <img',
            '                                    src={advancedIcon}',
            '                                    draggable={false}',
            '                                    width={20}',
            '                                    height={20}',
            '                                />',
            '                                <span className={styles.collapsibleLabel}>',
            '                                    <FormattedMessage',
            '                                        defaultMessage="Advanced"'
        ).trimEnd(),
        replace: lines(
            '                                <span className={styles.corocaPlainLabel}>',
            '                                    <FormattedMessage',
            '                                        defaultMessage="Advanced"'
        ).trimEnd(),
        applied: '<span className={styles.corocaPlainLabel}>'
    }
]);
edit('src/components/menu-bar/menu-bar.css', [{
    label: '.coroca-logo のスタイル',
    find: lines('.scratch-logo.clickable {', '    cursor: pointer;', '}').trimEnd(),
    replace: lines(
        '.scratch-logo.clickable {',
        '    cursor: pointer;',
        '}',
        '',
        '.coroca-logo {',
        '    height: 1.9rem;',
        '    margin: 0 .25rem 0 .5rem;',
        '    vertical-align: middle;',
        '    user-select: none;',
        '}',
        '',
        '/* アイコンを外したメニュー項目のラベル。.collapsible-label と違い、狭い幅でも畳まれない */',
        '.coroca-plain-label {',
        '    margin: 0 .5rem;',
        '}'
    ).trimEnd(),
    applied: '.coroca-logo {'
}]);

// 6. HTMLテンプレート: 読み込み中の色、エラー時の報告先、TurboWarp Desktop の案内
edit('src/playground/index.ejs', [
    {
        label: '読み込み画面の既定色を coroca の紫に',
        find: "var accent = '#ff4c4c';",
        replace: "var accent = '#704dff';"
    },
    {
        label: 'アクセント red を明示(既定でなくなったため)',
        find: lines("            } else if (parsed.accent === 'blue') {", "              accent = '#4c97ff';", '            }').trimEnd(),
        replace: lines(
            "            } else if (parsed.accent === 'blue') {",
            "              accent = '#4c97ff';",
            "            } else if (parsed.accent === 'red') {",
            "              accent = '#ff4c4c';",
            '            }'
        ).trimEnd(),
        applied: "parsed.accent === 'red'"
    },
    {
        label: 'noscript 内の TurboWarp Desktop の案内を削除',
        find: lines('          <p>Consider using <a href="https://desktop.turbowarp.org/">TurboWarp Desktop</a> if you are afraid of remote JavaScript.</p>'),
        replace: '',
        removal: true
    },
    {
        label: 'エラー時の「Please report」の宛先',
        find: 'href="https://scratch.mit.edu/users/GarboMuffin/#comments"',
        replace: `href="${FEEDBACK_URL}"`
    }
]);

// 7. ホーム画面: TurboWarp運営の「注目の作品」と閲覧数カウンターを外し、フッターを coroca のリンクに
edit('src/playground/render-interface.jsx', [
    {
        label: 'FeaturedProjects の import を削除',
        find: lines("import FeaturedProjects from '../components/tw-featured-projects/featured-projects.jsx';"),
        replace: '',
        removal: true
    },
    {
        label: 'TWWindchimeSubmitter の import を削除',
        find: lines("import TWWindchimeSubmitter from '../containers/tw-windchime-submitter.jsx';"),
        replace: '',
        removal: true
    },
    {
        label: 'brand から REPO_URL / FEEDBACK_URL を import',
        find: "import {APP_NAME} from '../lib/brand.js';",
        replace: "import {APP_NAME, FEEDBACK_URL, REPO_URL} from '../lib/brand.js';"
    },
    {
        label: '閲覧数カウンター(TurboWarpへ送信)を無効化',
        find: lines('                <TWWindchimeSubmitter />'),
        replace: '',
        removal: true
    },
    {
        label: 'TurboWarp運営の「注目の作品」を外す',
        find: lines(
            '                            <div className={styles.section}>',
            '                                <FeaturedProjects studio="27205657" />',
            '                            </div>'
        ),
        replace: '',
        removal: true
    },
    {
        label: 'フッター: TurboWarp Desktop へのリンクを削除',
        find: lines(
            '                    <a href="https://desktop.turbowarp.org/">',
            '                        {/* Do not translate */}',
            "                        {'TurboWarp Desktop'}",
            '                    </a>'
        ),
        replace: '',
        removal: true
    },
    {
        label: 'フッター: 埋め込みドキュメント(turbowarp.org用)を削除',
        find: lines(
            '                    <a href="https://docs.turbowarp.org/embedding">',
            '                        <FormattedMessage',
            '                            defaultMessage="Embedding"',
            '                            description="Link in footer to embedding documentation for embedding link"',
            '                            id="tw.footer.embed"',
            '                        />',
            '                    </a>'
        ),
        replace: '',
        removal: true
    },
    {
        label: 'フッター: TurboWarpのドキュメントトップを削除',
        find: lines(
            '                    <a href="https://docs.turbowarp.org/">',
            '                        <FormattedMessage',
            '                            defaultMessage="Documentation"',
            '                            description="Link in footer to additional documentation"',
            '                            id="tw.footer.documentation"',
            '                        />',
            '                    </a>'
        ),
        replace: '',
        removal: true
    },
    {
        label: 'フッター: Feedback & Bugs の宛先',
        find: 'href="https://scratch.mit.edu/users/GarboMuffin/#comments"',
        replace: 'href={FEEDBACK_URL}'
    },
    {
        label: 'フッター: Source Code の宛先(GPLのソース提示先)',
        find: 'href="https://github.com/TurboWarp/"',
        replace: 'href={REPO_URL}'
    }
]);

// 8. README: coroca であることと、TurboWarp 由来・ライセンスを明記(元のライセンス文は残す)
edit('README.md', [
    {
        label: '見出し',
        find: 'scratch-gui modified for use in [TurboWarp](https://turbowarp.org/)',
        replace: lines(
            '# coroca',
            '',
            'coroca is a Scratch mod (work in progress) built on [TurboWarp](https://turbowarp.org/)\'s fork of scratch-gui ("scratch-gui modified for use in TurboWarp").',
            'coroca is not affiliated with Scratch, the Scratch Team, the Scratch Foundation, or TurboWarp.'
        ).trimEnd(),
        applied: '# coroca'
    },
    {
        label: 'ライセンス文',
        find: "TurboWarp's modifications to Scratch are licensed under the GNU General Public License v3.0. See LICENSE or https://www.gnu.org/licenses/ for details.",
        replace: "TurboWarp's modifications to Scratch are licensed under the GNU General Public License v3.0, and coroca, as a derivative of that work, is distributed under the same license. See LICENSE or https://www.gnu.org/licenses/ for details.",
        applied: 'coroca, as a derivative of that work'
    }
], {optional: true});

// 9. 設定画面の説明文に残る "TurboWarp" (ユーザーに見える文言。翻訳ファイルの該当行も同様に置換)
edit('src/components/tw-settings-modal/settings-modal.jsx', [{
    label: '「TurboWarpがこのプロジェクトを読み込むとき」の文言',
    find: 'when TurboWarp loads this project',
    replace: 'when coroca loads this project'
}], {optional: true});
editLines(
    'src/lib/tw-translations/generated-translations.json',
    ['tw.settingsModal.storeProjectOptionsHelp', 'tw.gui.crashMessage.description'],
    'TurboWarp',
    'coroca',
    '翻訳文中のアプリ名(設定の説明・クラッシュ画面)',
    {optional: true}
);

// 10. 「高度な設定」のロゴ(TurboWarpのロゴ)のSVGは、どこからも参照されなくなったら削除する
//     (tw-desktop-icon.svg は同じロゴだが、Desktop版の設定項目が使うので触らない。Web版では表示されない)
function* walkAll(dir) {
    for (const ent of fs.readdirSync(dir, {withFileTypes: true})) {
        if (ent.name === 'node_modules') continue;
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) yield* walkAll(p);
        else yield p;
    }
}
function deleteIfUnreferenced(file, label) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) {
        record('already', file, label, '既に無い');
        return;
    }
    const base = path.basename(file);
    const hits = [];
    for (const f of walkAll(path.join(ROOT, 'src'))) {
        if (f === abs || !/\.(jsx?|css|html|ejs|json|md)$/i.test(f)) continue;
        if (fs.readFileSync(f, 'utf8').includes(base)) {
            hits.push(path.relative(ROOT, f));
            if (hits.length >= 3) break;
        }
    }
    if (hits.length) {
        record('skipped', file, label, `まだ参照があるので残します: ${hits.join(', ')}`);
        return;
    }
    record('applied', file, label);
    if (!DRY) fs.rmSync(abs);
}
deleteIfUnreferenced('src/components/menu-bar/tw-advanced.svg', 'TurboWarpロゴのSVG(参照なし)を削除');

// ---------------------------------------------------------------------------------------------------------------
// 結果の表示
const icon = {applied: '✔ 適用', already: '・ 適用済み', skipped: '△ スキップ', FAILED: '✘ 失敗'};
const tally = {};
for (const r of results) tally[r.status] = (tally[r.status] || 0) + 1;
console.log(`coroca branding ${DRY ? '(dry-run) ' : ''}— ${SLUG}`);
for (const r of results) {
    console.log(`${icon[r.status].padEnd(11)} ${r.file}  ${r.label}${r.detail ? '  [' + r.detail + ']' : ''}`);
}
console.log('\n' + Object.entries(tally).map(([k, v]) => `${k}: ${v}`).join(' / '));

if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
        '### coroca branding',
        '',
        Object.entries(tally).map(([k, v]) => `**${k}**: ${v}`).join(' / '),
        '',
        '| 結果 | ファイル | 内容 |',
        '|---|---|---|',
        ...results.map((r) => `| ${icon[r.status]} | \`${r.file}\` | ${r.label}${r.detail ? ' — ' + r.detail : ''} |`)
    ].join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
}
process.exit(tally.FAILED ? 1 : 0);
