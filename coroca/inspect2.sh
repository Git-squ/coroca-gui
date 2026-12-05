#!/usr/bin/env bash
# coroca 点検2: 圧縮保存の組み込み / コード専用エディタ / 性能計測 のために必要な実ソースを集める
#   GUI側        : 保存・読み込みの経路、メニュー、画面レイアウト(ステージの表示/非表示)、状態管理
#   VM側         : package-lock.json に固定されているコミットの scratch-vm(シリアライズ / ロード / ブロックのデータ構造)
#   ブロックエディタ: 同じく固定コミットの scratch-blocks(ファイル一覧と行数だけ)
# 使い方: bash coroca/inspect2.sh <出力フォルダ>
# 環境変数 GIT_BASE (既定 https://github.com) でクローン元を差し替えられる(テスト用)
set -uo pipefail
shopt -s nullglob globstar

OUT="${1:-coroca-inspect2}"
GUI="$OUT/gui"
GIT_BASE="${GIT_BASE:-https://github.com}"
mkdir -p "$GUI" "$OUT/vm" "$OUT/blocks"
OUT_ABS="$(cd "$OUT" && pwd)"   # cd した先からでも使えるように絶対パスにしておく
ERR="$OUT/errors.txt"
: > "$ERR"
: > "$OUT/pinned.txt"

copy() { # 存在するものだけ、相対パスを保ったままコピー
  local p
  for p in "$@"; do
    [ -e "$p" ] || continue
    mkdir -p "$GUI/$(dirname "$p")"
    cp -R "$p" "$GUI/$(dirname "$p")/"
  done
}

# ---------------------------------------------------------------- A. GUI
# 1) 保存・読み込みの経路を、キーワードで自動的に見つける(addons・ライブラリ・翻訳は除く)
KEYWORDS='saveProjectSb3|loadProject\(|jszip|JSZip|showSaveFilePicker|createObjectURL|downloadBlob|sb3-downloader|sb-file-uploader'
SRCOPT=(--include='*.js' --include='*.jsx' --exclude-dir=addons --exclude-dir=libraries --exclude-dir=tw-translations)
grep -rIlE "$KEYWORDS" "${SRCOPT[@]}" src 2>/dev/null | sort > "$OUT/save-load-files.txt"
while IFS= read -r f; do
  [ "$(stat -c %s "$f")" -le 200000 ] && copy "$f"
done < "$OUT/save-load-files.txt"
grep -rInE "$KEYWORDS" "${SRCOPT[@]}" src 2>/dev/null | cut -c1-200 | head -400 > "$OUT/save-load-lines.txt"

# 2) 画面レイアウト・モード・状態管理(コード専用エディタでステージを隠す設計に必要)
copy src/components/gui/gui.jsx src/containers/gui.jsx src/containers/stage-wrapper.jsx src/components/stage-wrapper \
     src/containers/blocks.jsx src/components/blocks src/lib/layout-constants.js src/lib/vm-manager-hoc.jsx \
     src/lib/project-fetcher-hoc.jsx src/lib/project-saver-hoc.jsx src/lib/sb-file-uploader-hoc.jsx \
     src/containers/sb3-downloader.jsx src/lib/download-blob.js \
     src/reducers/mode.js src/reducers/stage-size.js src/reducers/project-state.js src/reducers/vm-status.js \
     src/reducers/modals.js src/reducers/gui.js src/index.js src/playground/editor.jsx package.json

# 3) 一覧
find src -type f \( -name 'tw-*' -o -path '*/tw-*/*' \) -not -path 'src/addons/*' 2>/dev/null | sort > "$OUT/tw-files.txt"
ls -la src/addons 2>/dev/null | head -60 > "$OUT/addons-top.txt"
find src -type f -not -path 'src/addons/*' -printf '%s %p\n' 2>/dev/null | sort -k2 > "$OUT/gui-file-sizes.txt"

# 4) TurboWarp 系の依存が、どのコミットに固定されているか
node -e '
const l = require("./package-lock.json"); const p = l.packages || {};
for (const [k, v] of Object.entries(p)) {
  const r = v.resolved || "";
  if (/turbowarp|scratch-/i.test(k + r)) console.log(k.padEnd(48), String(v.version || "").padEnd(14), r);
}' > "$OUT/locked-turbowarp-deps.txt" 2>>"$ERR"

# ---------------------------------------------------------------- B/C. 固定コミットの scratch-vm / scratch-blocks
lockinfo() { # package-lock.json から "owner/repo sha" を取り出す
  node -e '
const l = require("./package-lock.json"); const e = (l.packages || {})["node_modules/" + process.argv[1]];
if (!e || !e.resolved) process.exit(1);
const m = e.resolved.match(/github\.com[:\/]+([^#]+?)(?:\.git)?#([0-9a-f]{7,40})/);
if (!m) process.exit(1);
console.log(m[1] + " " + m[2]);' "$1" 2>/dev/null
}
clone_at() { # 名前 保存先
  local name="$1" dest="$2" info repo sha
  info="$(lockinfo "$name")"
  if [ -z "$info" ]; then echo "$name: package-lock.json にコミットの記載がありません" >> "$ERR"; return 1; fi
  repo="${info% *}"; sha="${info#* }"
  echo "$name: $repo @ $sha" >> "$OUT/pinned.txt"
  rm -rf "$dest"
  if ! git clone --quiet --filter=blob:none --no-checkout "$GIT_BASE/$repo.git" "$dest" 2>>"$OUT/git-log.txt"; then
    echo "$name: clone に失敗しました" >> "$ERR"; return 1
  fi
  if ! git -C "$dest" checkout --quiet "$sha" 2>>"$OUT/git-log.txt"; then
    echo "$name: checkout に失敗しました ($sha)" >> "$ERR"; return 1
  fi
}

TMP="$(mktemp -d)"
if clone_at scratch-vm "$TMP/vm"; then
  V="$TMP/vm"
  for f in package.json README.md LICENSE; do [ -e "$V/$f" ] && cp "$V/$f" "$OUT/vm/"; done
  while IFS= read -r f; do
    [ -e "$V/$f" ] || continue
    [ "$(stat -c %s "$V/$f")" -le 300000 ] || { echo "vm: $f は大きすぎるのでスキップ" >> "$ERR"; continue; }
    (cd "$V" && cp --parents "$f" "$OUT_ABS/vm/")
  done < <(cd "$V" && git ls-files src/virtual-machine.js src/index.js 'src/serialization/*.js' src/engine/blocks.js)
  (cd "$V" && git ls-files src | xargs wc -l 2>/dev/null) > "$OUT/vm/file-lines.txt"
fi
if clone_at scratch-blocks "$TMP/blk"; then
  B="$TMP/blk"
  for f in package.json README.md; do [ -e "$B/$f" ] && cp "$B/$f" "$OUT/blocks/"; done
  (cd "$B" && git ls-files | awk -F/ '{print $1}' | sort | uniq -c | sort -rn) > "$OUT/blocks/top-level.txt"
  (cd "$B" && git ls-files core blocks_vertical blocks_common 2>/dev/null | xargs wc -l 2>/dev/null | sort -rn | head -120) > "$OUT/blocks/core-file-lines.txt"
fi
rm -rf "$TMP"

# ---------------------------------------------------------------- 要約
{
  echo "### coroca inspect 2"
  echo
  echo "- commit: $(git rev-parse --short HEAD 2>/dev/null)"
  echo "- 保存・読み込みに関係するGUIファイル: $(wc -l < "$OUT/save-load-files.txt" | tr -d ' ')件"
  echo "- 固定コミット: $(tr '\n' ' ' < "$OUT/pinned.txt")"
  echo "- VMから集めたファイル: $(find "$OUT/vm" -type f | wc -l)件 / ブロックエディタの一覧: $(find "$OUT/blocks" -type f | wc -l)件"
  echo "- 集めた合計: $(find "$OUT" -type f | wc -l)ファイル / $(du -sh "$OUT" | cut -f1)"
  if [ -s "$ERR" ]; then echo "- **注意(errors.txt)**: $(wc -l < "$ERR" | tr -d ' ')行"; fi
} | tee "${GITHUB_STEP_SUMMARY:-/dev/null}"
exit 0
