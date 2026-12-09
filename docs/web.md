# 手机网页版

一套用 HTML5 + JavaScript 写的游戏，打开网页就能在手机上玩，不用装软件、不用打包。
代码放在 `web/` 目录里，纯静态页面，没有构建步骤，用任何静态服务器都能跑。

## 怎么玩

线上地址：**https://hund9178.github.io/python-games/**

手机浏览器打开就能玩，不用装软件、不用打包。
存档、记录都存在手机浏览器本地（localStorage），换浏览器或者清除浏览器数据会丢。

## 目录

```
web/
├── index.html            首页：五个游戏的入口
├── shared/
│   ├── game.css          公共样式（顶栏、状态条、按钮、弹窗）
│   └── xiangqi-rules.js  象棋规则引擎 + AI（象棋专用）
├── chess/                中国象棋
│   ├── index.html
│   ├── chess.css
│   ├── chess.js
│   └── ai-worker.js      AI 放在后台线程里算，不卡界面
├── snake/                贪吃蛇
│   ├── index.html
│   └── snake.js
├── ball/                 弹球
│   ├── index.html
│   └── ball.js
├── arrow/                射箭
│   ├── index.html
│   └── arrow.js
├── guess/                猜数字
│   ├── index.html
│   └── guess.js
└── tests/                自动测试（浏览器里跑）
    ├── engine-test.html  象棋引擎和 Python 版对拍
    ├── chess-play.html   象棋界面模拟手指操作测试
    ├── games-play.html   另外四个游戏的触摸操作测试
    ├── cases.js          对拍用的局面数据（由 tools/gen_engine_cases.py 生成）
    └── ...
```

## 各游戏的手机操作

| 游戏 | 电脑版 | 手机版 |
|---|---|---|
| 中国象棋 | 鼠标点子 | 点一下选子，再点一下落子；底部按钮是新局、悔棋、提示、难度、人机、存档 |
| 贪吃蛇 | 方向键 | 手指在屏幕上滑一滑就转向；点一下开始，再点一下暂停 |
| 弹球 | 空格加速、R 定住 | 按住画布朝手指方向蓄力，松手弹出去；「定住球」按钮锁住再放开 |
| 射箭 | 鼠标瞄准、空格射箭 | 按住画布瞄准，松手射箭；「慢动作」按钮进林克时间 |
| 猜数字 | 键盘输入 | 屏幕上的数字键盘 |

## 象棋规则引擎是照着 Python 版写的

`web/shared/xiangqi-rules.js` 是 `xiangqi_rules.py` 的 JavaScript 版本：走法生成、
攻击判定（含飞将）、局面评估、搜索、中文记谱都一一对应，局面用 Zobrist 哈希判重复。

为了确认两边真的一致，用 `tools/gen_engine_cases.py` 从 Python 引擎里导出局面
（3 局随机对局的每一步 + 4 个手工摆的疑难局面），浏览器里逐条对比：

```bash
python tools/gen_engine_cases.py        # 生成 web/tests/cases.js
```

打开 `web/tests/engine-test.html` 看结果，标题会显示 `PASS n` 或 `FAIL n`。

## 自动测试

浏览器打开 `web/tests/` 里的页面就能跑：

- `engine-test.html` — 象棋引擎和 Python 版对拍
- `chess-play.html` — 象棋界面模拟手指点击、走子、AI 应手、悔棋、提示、存读棋局
- `games-play.html` — 贪吃蛇、弹球、射箭、猜数字的触摸操作测试

本地起个服务器（不要直接双击 html 文件，浏览器会拦下跨文件读取）：

```bash
python -m http.server 8000
```

然后打开 `http://127.0.0.1:8000/web/index.html`。

## 放到 GitHub Pages

网站发布在 `gh-pages` 分支上，这个分支的根目录就是网站根目录。

改完 `web/` 里的东西，用脚本同步过去：

```bash
python tools/publish_web.py           # 先看看有什么要发布
python tools/publish_web.py --push    # 真的推上去
```

脚本会在独立的工作区里操作，不会影响正在用的 `main` 分支。
推上去后 GitHub Pages 会在一两分钟内更新。

发布后的地址是 <https://hund9178.github.io/python-games/>。
