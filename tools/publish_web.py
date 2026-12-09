# -*- coding: utf-8 -*-
"""把 web/ 目录发布到 gh-pages 分支，让 GitHub Pages 更新。

用法：
    python tools/publish_web.py            # 只看看有什么要发布
    python tools/publish_web.py --push     # 真的推上去

原理：
    gh-pages 分支的根目录就是网站根目录，所以把 web/ 里面的东西搬到分支根上，
    再加一个 .nojekyll（告诉 GitHub 别用 Jekyll 处理这些静态文件）。
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(REPO, "web")
BRANCH = "gh-pages"


def run(args, cwd=None, check=True):
    result = subprocess.run(args, cwd=cwd, capture_output=True, text=True,
                            encoding="utf-8", errors="replace")
    if check and result.returncode != 0:
        sys.stderr.write(result.stdout + result.stderr)
        raise SystemExit("命令失败：%s" % " ".join(args))
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--push", action="store_true", help="推送到 GitHub")
    args = parser.parse_args()

    if not os.path.isdir(WEB):
        raise SystemExit("找不到 web 目录：%s" % WEB)

    work = tempfile.mkdtemp(prefix="ghpages-")
    try:
        # 用独立的工作区，避免动到正在用的 main 分支
        run(["git", "worktree", "add", work, BRANCH], cwd=REPO)

        # 清空工作区里除 .git 以外的东西
        for name in os.listdir(work):
            if name == ".git":
                continue
            path = os.path.join(work, name)
            if os.path.isdir(path) and not os.path.islink(path):
                shutil.rmtree(path)
            else:
                os.remove(path)

        # 把 web/ 的内容搬到根上
        for name in os.listdir(WEB):
            src = os.path.join(WEB, name)
            dst = os.path.join(work, name)
            if os.path.isdir(src):
                shutil.copytree(src, dst)
            else:
                shutil.copy2(src, dst)

        # 别让 Jekyll 动这些文件
        open(os.path.join(work, ".nojekyll"), "w").close()

        run(["git", "add", "-A"], cwd=work)
        status = run(["git", "status", "--porcelain"], cwd=work).stdout.strip()
        if not status:
            print("没有变化，不用发布。")
            return

        changed = [ln for ln in status.split("\n") if ln.strip()]
        print("要发布的文件：")
        for ln in changed[:40]:
            print("  " + ln)
        if len(changed) > 40:
            print("  …… 还有 %d 个" % (len(changed) - 40))

        if not args.push:
            print("\n加上 --push 就会真的推上去。")
            return

        run(["git", "-c", "user.name=hunder",
             "-c", "user.email=318663044+hund9178@users.noreply.github.com",
             "commit", "-m", "更新手机网页版"], cwd=work)
        run(["git", "push", "origin", BRANCH], cwd=REPO)
        print("\n已推送，GitHub Pages 会在一两分钟内更新。")
    finally:
        subprocess.run(["git", "worktree", "remove", "--force", work],
                       cwd=REPO, capture_output=True)
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
