#!/usr/bin/env bash
# coroca 点検スクリプト
# TurboWarp(scratch-gui)のソースから、coroca化のパッチを正確に書くために必要な情報を集める。
# 集めるもの: テーマ定義 / ブランド名が出てくる場所 / メニューバー / 静的ファイル / ビルド設定 / 上流のCI設定
# 使い方: bash coroca/inspect.sh <出力フォルダ>
set -uo pipefail
shopt -s nullglob globstar

OUT="${1:-coroca-inspect}"
FILES="$OUT/files"
mkdir -p "$FILES"

copy() { # 存在するものだけ、相対パスを保ったままコピー
  local p
  for p in "$@"; do
    [ -e "$p" ] || continue
    mkdir -p "$FILES/$(dirname "$p")"
    cp -R "$p" "$FILES/$(dirname "$p")/"
  done
}
copy_small_text() { # ディレクトリ内の小さいテキストファイルだけコピー(<=200KB)
  local dir="$1" f
  [ -d "$dir" ] || return 0
  while IFS= read -r f; do
    mkdir -p "$FILES/$(dirname "$f")"
    cp "$f" "$FILES/$f"
  done < <(find "$dir" -type f -size -200k \( -name '*.js' -o -name '*.jsx' -o -name '*.css' -o -name '*.json' -o -name '*.ejs' -o -name '*.html' -o -name '*.md' -o -name '*.txt' -o -name '*.webmanifest' -o -name '*.svg' \) 2>/dev/null | sort)
}

# --- 基本情報
{
  echo "# repo"
  git rev-parse HEAD 2>/dev/null
  git log -1 --format='%H%n%an%n%ad%n%s' 2>/dev/null
  git remote -v 2>/dev/null
  echo; echo "# .nvmrc"; cat .nvmrc 2>/dev/null
} > "$OUT/repo-info.txt"

# --- 主要ファイル
copy .nvmrc package.json webpack.config.js TRADEMARK README.md LICENSE .babelrc .browserslistrc prune-gh-pages.sh
copy .github/workflows
copy src/lib/themes
copy src/css
copy src/lib/brand.js src/lib/brand.jsx
copy_small_text src/components/menu-bar
copy src/lib/tw-translations/index.js
copy_small_text src/playground
copy_small_text static
copy_small_text src/lib/settings
copy_small_text src/lib/default-project

# 隠しファイル(.github, .nvmrc など)はアーティファクトのアップロードで落とされることがあるので、名前を変えて残す
for h in .github .nvmrc .babelrc .browserslistrc; do
  [ -e "$FILES/$h" ] && mv "$FILES/$h" "$FILES/dot-${h#.}"
done

# --- ファイル一覧 (src/addons は数が多いので除外して件数だけ)
find src static -type f -not -path 'src/addons/*' 2>/dev/null | sort > "$OUT/file-list.txt"
{ echo "src/addons のファイル数: $(find src/addons -type f 2>/dev/null | wc -l)"; } > "$OUT/addons-count.txt"
ls -la src/components/menu-bar 2>/dev/null > "$OUT/menu-bar-dir.txt"
ls -la static 2>/dev/null > "$OUT/static-dir.txt"
ls -la src/lib/themes src/lib/themes/accent src/lib/themes/gui 2>/dev/null > "$OUT/themes-dir.txt"

# --- 「TurboWarp」「Scratch」が出てくる場所 (名前の置き換え対象を洗い出す)
EXCL=(--exclude-dir=addons --exclude-dir=libraries --exclude-dir=node_modules --exclude=package-lock.json --exclude=CHANGELOG.md)
INC=(--include='*.js' --include='*.jsx' --include='*.ejs' --include='*.html' --include='*.json' --include='*.css' --include='*.webmanifest')
grep -rIc -i "turbowarp" "${INC[@]}" "${EXCL[@]}" src static webpack.config.js package.json 2>/dev/null | grep -v ':0$' | sort -t: -k2 -nr > "$OUT/turbowarp-mentions-by-file.txt"
grep -rIn -i "turbowarp" "${INC[@]}" "${EXCL[@]}" src static webpack.config.js package.json 2>/dev/null | cut -c1-260 | head -3000 > "$OUT/turbowarp-mentions.txt"
grep -rIno -i "https\?://[a-zA-Z0-9./_-]*turbowarp[a-zA-Z0-9./_#?=&-]*" "${INC[@]}" "${EXCL[@]}" src static 2>/dev/null | sed 's/^[^:]*:[0-9]*://' | sort | uniq -c | sort -rn | head -150 > "$OUT/turbowarp-urls.txt"
grep -rIn "APP_NAME\|ACCENT_\|DEFAULT_ACCENT\|accent" "${INC[@]}" "${EXCL[@]}" src/lib src/reducers src/containers src/components 2>/dev/null | cut -c1-220 | head -400 > "$OUT/accent-and-brand-refs.txt"
grep -rIn "\.svg'\|\.png'\|\.ico'" "${INC[@]}" --include='*.jsx' src/components/menu-bar 2>/dev/null | cut -c1-200 > "$OUT/menu-bar-asset-imports.txt"

# --- 要約
{
  echo "### coroca inspect"
  echo
  echo "- commit: $(git rev-parse --short HEAD 2>/dev/null)"
  echo "- .nvmrc: $(cat .nvmrc 2>/dev/null)"
  echo "- テーマ定義: $(ls src/lib/themes 2>/dev/null | tr '\n' ' ')"
  echo "- accent: $(ls src/lib/themes/accent 2>/dev/null | tr '\n' ' ')"
  echo "- brand.js: $([ -e src/lib/brand.js ] && echo あり || echo なし)"
  echo "- 「TurboWarp」を含むファイル数: $(wc -l < "$OUT/turbowarp-mentions-by-file.txt" | tr -d ' ')"
  echo "- 集めたファイル数: $(find "$FILES" -type f | wc -l) / 合計サイズ: $(du -sh "$OUT" | cut -f1)"
} | tee "${GITHUB_STEP_SUMMARY:-/dev/null}"
