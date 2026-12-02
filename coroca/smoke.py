#!/usr/bin/env python3
"""coroca スモークテスト (CI用)

ビルド済みのGUI(scratch-guiの build/)を静的サーバーで配信し、ヘッドレスChromiumで開いて、
  ・ライト/ダーク両方のスクリーンショット
  ・メニューバーの背景色、画面上部のロゴ要素、:root のCSS変数、<title>/<link rel=icon> など
を書き出す。ホスティングしなくても「ビルドできたか」「どう見えるか」が確認できる。

使い方: python3 coroca/smoke.py <ビルドのフォルダ> <出力フォルダ> [--base /サブパス/] [--page editor.html]
終了コード: 0 = 正常 / 1 = 画面が出ない・JSエラーなどの異常 (情報だけの項目では失敗にしない)
"""
import argparse
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
import time
from pathlib import Path
from urllib.parse import unquote

from playwright.sync_api import sync_playwright

MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon',
    '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.txt': 'text/plain; charset=utf-8',
    '.webmanifest': 'application/manifest+json', '.xml': 'application/xml',
}


class Handler(http.server.SimpleHTTPRequestHandler):
    base = '/'

    def log_message(self, *args):  # ログを静かに
        pass

    def translate_path(self, path):
        path = unquote(path.split('?', 1)[0].split('#', 1)[0])
        if self.base != '/':
            if not path.startswith(self.base):
                return str(Path(self.directory) / '__not_found__')
            path = '/' + path[len(self.base):]
        return super().translate_path(path)

    def guess_type(self, path):
        return MIME.get(os.path.splitext(path)[1].lower()) or super().guess_type(path)


PROBE_JS = r"""
() => {
  const clsOf = (e) => String((e.className && e.className.baseVal !== undefined) ? e.className.baseVal : e.className || '').slice(0, 200);
  const webgl = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } })();
  const rootVars = {};
  try {
    for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
      for (const r of rules) {
        if (r.style && r.selectorText && /(^|,)\s*:root\b/.test(r.selectorText)) {
          for (let i = 0; i < r.style.length; i++) { const n = r.style[i]; if (n.startsWith('--')) rootVars[n] = r.style.getPropertyValue(n).trim(); }
        }
      }
    }
  } catch (e) {}
  const inlineVars = {};
  const st = document.documentElement.style;
  for (let i = 0; i < st.length; i++) { const n = st[i]; if (n.startsWith('--')) inlineVars[n] = st.getPropertyValue(n).trim(); }
  const walkBg = (el) => {
    while (el) {
      const bg = getComputedStyle(el).backgroundColor;
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return { bg, tag: el.tagName, cls: clsOf(el) };
      el = el.parentElement;
    }
    return null;
  };
  const topEl = document.elementFromPoint(3, 3);
  const topImages = [...document.querySelectorAll('img, svg, image')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < 70 && r.width > 0; })
    .slice(0, 16)
    .map((e) => { const r = e.getBoundingClientRect(); return { tag: e.tagName, cls: clsOf(e), alt: e.getAttribute('alt') || '', src: (e.currentSrc || e.getAttribute('src') || e.getAttribute('href') || '').slice(0, 220), w: Math.round(r.width), h: Math.round(r.height) }; });
  const head = [...document.querySelectorAll('meta[name], link[rel*=icon], link[rel=manifest]')].map((e) => e.outerHTML.slice(0, 240));
  return { title: document.title, lang: document.documentElement.lang, canvases: document.querySelectorAll('canvas').length,
           textLen: document.body ? document.body.innerText.length : 0, webgl, menuBar: walkBg(topEl), topImages, head, rootVars, inlineVars,
           ua: navigator.userAgent };
}
"""

LAUNCH_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']


def same_color(a, b, tol=1):
    """'rgb(112, 77, 255)' 形式どうしを、各成分 ±tol(丸めの差)まで同じ色とみなす"""
    import re
    ra = [int(x) for x in re.findall(r'\d+', a)[:3]]
    rb = [int(x) for x in re.findall(r'\d+', b)[:3]]
    return len(ra) == 3 and len(rb) == 3 and all(abs(x - y) <= tol for x, y in zip(ra, rb))


def serve(root, base):
    handler = functools.partial(Handler, directory=str(root))
    Handler.base = base
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('build_dir')
    ap.add_argument('out_dir')
    ap.add_argument('--base', default='/')
    ap.add_argument('--page', default='editor.html')
    ap.add_argument('--wait', type=float, default=5.0, help='描画後の待ち秒数')
    ap.add_argument('--expect-title', default='', help='<title> にこの文字列が含まれることを確認')
    ap.add_argument('--expect-menu-bg', default='', help='ライトテーマのメニューバー背景色(例: "rgb(112, 77, 255)")を確認')
    ap.add_argument('--expect-logo-alt', default='', help='画面上部に alt がこの値の画像があることを確認')
    args = ap.parse_args()

    root = Path(args.build_dir).resolve()
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    base = args.base if args.base.endswith('/') else args.base + '/'
    if not base.startswith('/'):
        base = '/' + base
    if not (root / args.page).exists():
        print(f'ERROR: {root / args.page} がありません (ビルドが出力されていない?)')
        print('build/ の中身:', sorted(p.name for p in root.iterdir())[:40] if root.exists() else '(フォルダなし)')
        return 1

    srv = serve(root, base)
    port = srv.server_address[1]
    url = f'http://127.0.0.1:{port}{base}{args.page}'
    print('serving', root, 'at', url)

    report = {'url': url, 'pages': {}, 'failures': []}
    with sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        report['browser'] = f'chromium {browser.version}'
        for scheme in ('light', 'dark'):
            ctx = browser.new_context(viewport={'width': 1366, 'height': 800}, color_scheme=scheme)
            page = ctx.new_page()
            logs = []
            page.on('console', lambda m, logs=logs: logs.append(f'[{m.type}] {m.text}') if m.type in ('error', 'warning') else None)
            page.on('pageerror', lambda e, logs=logs: logs.append(f'[pageerror] {e}'))
            page.on('requestfailed', lambda r, logs=logs: logs.append(f'[requestfailed] {r.url} {r.failure}'))
            page.on('response', lambda r, logs=logs: logs.append(f'[http {r.status}] {r.url}') if r.status >= 400 else None)
            t0 = time.time()
            page.goto(url, wait_until='load', timeout=120_000)
            try:
                page.wait_for_selector('canvas', timeout=60_000)
            except Exception:
                logs.append('[smoke] 60秒待っても <canvas> (ステージ) が現れない')
            page.wait_for_timeout(int(args.wait * 1000))
            page.screenshot(path=str(out / f'editor-{scheme}.png'))
            info = page.evaluate(PROBE_JS)
            info['loadSeconds'] = round(time.time() - t0, 1)
            info['logs'] = logs[:80]
            report['pages'][scheme] = info
            if args.expect_title and args.expect_title.lower() not in info['title'].lower():
                report['failures'].append(f"{scheme}: <title> に「{args.expect_title}」が含まれない (title={info['title']!r})")
            if scheme == 'light' and args.expect_menu_bg:
                got = ((info['menuBar'] or {}).get('bg') or '')
                if not same_color(got, args.expect_menu_bg):
                    report['failures'].append(f"light: メニューバーの背景色が期待と違う (期待 {args.expect_menu_bg} / 実際 {got or '不明'})")
            if args.expect_logo_alt and not any(i.get('alt') == args.expect_logo_alt for i in info['topImages']):
                report['failures'].append(f"{scheme}: 画面上部に alt=\"{args.expect_logo_alt}\" のロゴ画像が見つからない")
            if info['canvases'] == 0:
                report['failures'].append(f'{scheme}: canvasが無い')
            if info['textLen'] < 20:
                report['failures'].append(f'{scheme}: 画面にほとんど文字が出ていない')
            if any(l.startswith('[pageerror]') for l in logs):
                report['failures'].append(f'{scheme}: JSの未処理エラーあり')
            ctx.close()
        browser.close()
    srv.shutdown()

    (out / 'smoke-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

    # GitHub Actions の要約にも出す
    lines = ['### coroca smoke test', '', f"- ブラウザ: {report['browser']}", f"- URL: `{report['url']}`"]
    for scheme, info in report['pages'].items():
        mb = info['menuBar']
        lines += [
            '', f'**{scheme}**',
            f"- title: `{info['title']}` / canvas: {info['canvases']} / WebGL: {info['webgl']} / 読み込み: {info['loadSeconds']}秒",
            f"- メニューバー背景: `{mb['bg'] if mb else '不明'}` (`{(mb or {}).get('cls', '')[:80]}`)",
            f"- 上部のロゴ候補: {len(info['topImages'])}個 / :root変数: {len(info['rootVars'])}個 / インライン変数: {len(info['inlineVars'])}個",
            f"- コンソールのエラー/警告/失敗: {len(info['logs'])}件",
        ]
    lines += ['', '結果: ' + ('**NG** ' + ' / '.join(report['failures']) if report['failures'] else '**OK**')]
    summary = '\n'.join(lines)
    print(summary)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as f:
            f.write(summary + '\n')
    return 1 if report['failures'] else 0


if __name__ == '__main__':
    sys.exit(main())
