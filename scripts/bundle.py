"""把可视化网站打包成可离线双击打开的目录 + zip：
数据（web/data/*.json）和 Rust 源码内联进 bundle.js，避免 file:// 下 fetch 失败。
用法：python scripts/bundle.py [输出目录]   默认 ../route-web（独立项目，不依赖 pixi），同时生成同名 .zip
"""
import json, pathlib, shutil, sys, zipfile

root = pathlib.Path(__file__).resolve().parent.parent
web = root / "web"
out = pathlib.Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else (root.parent / "route-web")
if out.exists():
    # 只清理本脚本生成的文件，不动目录里的其他内容（如 .git）
    for p in out.iterdir():
        if p.name in {"index.html", "app.js", "concepts.js", "engine.js", "specs.js", "style.css", "zoo.js", "bundle.js", "README.md", "data"}:
            shutil.rmtree(p) if p.is_dir() else p.unlink()
out.mkdir(parents=True, exist_ok=True)
for f in ["app.js", "concepts.js", "engine.js", "specs.js", "style.css", "zoo.js"]:
    shutil.copy(web / f, out / f)
data = {p.stem: json.loads(p.read_text()) for p in sorted((web / "data").glob("*.json"))}
src = {"../" + p.relative_to(root).as_posix(): p.read_text() for p in sorted((root / "src").rglob("*.rs"))}
shutil.copytree(web / "data", out / "data")  # 原始 JSON 一并保留，便于查看 / 二次分析
(out / "bundle.js").write_text("window.__BUNDLE = " + json.dumps({"data": data, "src": src}, ensure_ascii=False, separators=(",", ":")) + ";\n")
html = (web / "index.html").read_text()
html = html.replace('<script src="engine.js"></script>', '<script src="bundle.js"></script>\n<script src="engine.js"></script>')
(out / "index.html").write_text(html)
(out / "README.md").write_text("""# route-web · 仓储拓扑路径规划可视化（独立版）

不需要 pixi、Rust 或 Python：**直接双击 `index.html`** 即可在浏览器中打开（Chrome / Edge / Safari / Firefox）。

- 实验数据（`data/*.json`）和 Rust 源码已内联在 `bundle.js` 中，`file://` 下也能正常加载；
- 交互实验台（A*、D* Lite、CBS、匈牙利、值迭代、打滑 MDP 等）由 `engine.js` / `zoo.js` 在浏览器内实时计算；
- 公式（KaTeX）、图表（Chart.js）、代码高亮（highlight.js）和字体从 CDN 加载，**首次打开需要联网**。

也可以用任意静态服务器托管，例如 `python3 -m http.server 8000`，或直接部署到 GitHub Pages / Netlify。

| 文件 | 作用 |
|---|---|
| `index.html` | 页面结构 |
| `app.js` `concepts.js` `zoo.js` | 页面逻辑、术语 / 保证阶梯 / 建模演化、差距全景与 RL 章节 |
| `engine.js` | 交互实验台用的算法 JS 移植 |
| `specs.js` | 39 个算法的统一规格 |
| `bundle.js` | 内联的实验数据与 Rust 源码 |
| `data/` | 原始实验数据（与 bundle.js 内容相同） |

数据由主项目 `route_core` 的 `pixi run experiments` 与 `pixi run sweeps` 生成，
在主项目中执行 `python3 scripts/bundle.py` 即可重新生成本目录。
""")
zp = root / "dist" / (out.name + ".zip")
zp.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(zp, "w", zipfile.ZIP_DEFLATED) as z:
    for p in sorted(out.rglob("*")):
        z.write(p, p.relative_to(out.parent))
print(f"{out}  ({sum(p.stat().st_size for p in out.rglob('*')) / 1e6:.1f} MB)\n{zp}  ({zp.stat().st_size / 1e6:.1f} MB)")
