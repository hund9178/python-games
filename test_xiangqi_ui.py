# -*- coding: utf-8 -*-
"""象棋界面交互测试：无头模式驱动，输出截图到临时目录。"""

import json
import os
import shutil
import sys
import tempfile
import time

os.environ.setdefault('SDL_VIDEODRIVER', 'dummy')
os.environ.setdefault('SDL_AUDIODRIVER', 'dummy')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import pygame
import xiangqi
from xiangqi_rules import RED, BLACK, Piece, legal_moves

TMP = tempfile.gettempdir()
fails = []


def check(name, cond, detail=''):
    print('%s %s%s' % ('[PASS]' if cond else '[FAIL]', name,
                       ('  -> ' + detail) if (detail and not cond) else ''))
    if not cond:
        fails.append(name)


def setpos(app, placements, turn=RED):
    st = app.state
    st.board = [[None] * 9 for _ in range(10)]
    st.king_pos = {RED: None, BLACK: None}
    for (r, c, kind, color) in placements:
        st.board[r][c] = Piece(kind, color)
        if kind == 'K':
            st.king_pos[color] = (r, c)
    st.turn = turn
    st._recompute_hash()
    return st


app = xiangqi.XiangqiApp(fullscreen=False)
BX = app.board_x
BY = app.board_y

check('窗口尺寸', app.screen.get_size() == (660, 1000), str(app.screen.get_size()))
check('没有右侧栏', not hasattr(xiangqi, 'PANEL_X'))
check('暂停面板按钮 11 个', len(app.pause_buttons) == 11, str(len(app.pause_buttons)))
check('按钮尺寸够大', all(b['rect'].width >= 100 and b['rect'].height >= 44
                          for b in app.pause_buttons))
check('主界面没有底部按钮行', not hasattr(app, 'buttons'))
check('初始 32 枚棋子',
      sum(1 for r in range(10) for c in range(9) if app.state.board[r][c]) == 32)
app.draw(); pygame.image.save(app.screen, os.path.join(TMP, 'xq_start.png'))

# --- 布局自适应 -----------------------------------------------------------
lay_big = xiangqi.Layout(1920, 1080)
check('全屏布局不超出屏幕',
      lay_big.frame_y + lay_big.frame_h <= 1080 and lay_big.frame_x >= 0,
      '%d %d' % (lay_big.frame_y, lay_big.frame_h))
check('全屏时格子变大', lay_big.cell > app.layout.cell,
      '%d vs %d' % (lay_big.cell, app.layout.cell))
lay_small = xiangqi.Layout(1366, 768)
check('小屏布局不超出屏幕',
      lay_small.frame_y + lay_small.frame_h <= 768,
      '%d %d' % (lay_small.frame_y, lay_small.frame_h))
check('小屏时格子缩小', lay_small.cell < lay_big.cell,
      '%d vs %d' % (lay_small.cell, lay_big.cell))

# --- 棋谱面板的位置（不能压住棋盘）---------------------------------------
check('全屏：棋谱在棋盘下方',
      lay_big.rec.y >= lay_big.frame_y + lay_big.frame_h,
      '%d %d' % (lay_big.rec.y, lay_big.frame_y + lay_big.frame_h))
check('全屏：棋谱不出屏', lay_big.rec.bottom < 1080, str(lay_big.rec.bottom))
check('小屏：棋谱不出屏', lay_small.rec.bottom < 768, str(lay_small.rec.bottom))
check('窗口：棋谱不出屏', app.layout.rec.bottom < 1000, str(app.layout.rec.bottom))
check('暂停按钮在顶栏里', lay_big.banner.colliderect(lay_big.pause_btn))
check('暂停面板在屏幕内',
      lay_big.pause_box.left >= 0 and lay_big.pause_box.right <= 1920
      and lay_big.pause_box.top >= 0 and lay_big.pause_box.bottom <= 1080,
      str(lay_big.pause_box))

# --- 双人模式：点击选中 -> 点击落子 ---------------------------------------
app.mode = 'pvp'
app.on_left_click((BX(1), BY(7)))          # 红炮 (7,1)
check('点击炮后被选中', app.selected == (7, 1), str(app.selected))
check('炮的可落点 12 个', len(app.legal_targets) == 12, str(len(app.legal_targets)))
app.on_left_click((BX(4), BY(7)))          # 平到中路
check('点击目标后完成走子', app.last_move == (7, 1, 7, 4), str(app.last_move))
check('走法已记录', app.history == [('炮八平五', RED, '')], str(app.history))
check('轮到黑方', app.state.turn == BLACK)

# --- 右键取消 -------------------------------------------------------------
app.on_left_click((BX(7), BY(2)))          # 黑炮 (2,7)，此时轮到黑方
check('选中黑炮', app.selected == (2, 7), str(app.selected))
pygame.event.post(pygame.event.Event(pygame.MOUSEBUTTONDOWN, button=3, pos=(0, 0)))
for ev in pygame.event.get():
    app.handle_event(ev)
check('右键取消选择', app.selected is None, str(app.selected))

# --- 黑方也走一步 ---------------------------------------------------------
app.on_left_click((BX(7), BY(2)))          # 黑炮 (2,7)
app.on_left_click((BX(4), BY(2)))          # 平到中路
check('黑方走子', app.last_move == (2, 7, 2, 4), str(app.last_move))
check('记录两条着法', len(app.history) == 2, str(app.history))

# --- 悔棋（双人模式退一步）------------------------------------------------
app.undo()
check('双人悔棋后退回红方', app.state.turn == BLACK, str(app.state.turn))
check('双人悔棋后记录剩一条', len(app.history) == 1, str(app.history))

# --- 人机模式：AI 应手 + 悔棋两步 -----------------------------------------
app.mode = 'ai'
app.human_color = RED
app.new_game()
app.on_left_click((BX(1), BY(7)))
app.on_left_click((BX(4), BY(7)))
check('人机模式红方走子', app.last_move == (7, 1, 7, 4), str(app.last_move))

app.start_ai()
t0 = time.time()
while app.ai_pending and time.time() - t0 < 20:
    app.poll_ai()
    time.sleep(0.05)
check('AI 在 20 秒内落子',
      app.last_move is not None and app.last_move != (7, 1, 7, 4), str(app.last_move))
check('AI 落子后轮到红方', app.state.turn == RED, str(app.state.turn))
check('AI 落子有记录', len(app.history) == 2, str(app.history))

app.undo()
check('人机悔棋后回到红方', app.state.turn == RED, str(app.state.turn))
check('人机悔棋清空记录', len(app.history) == 0, str(app.history))
check('悔棋后记住 AI 上一步', app.ai_avoid is not None, str(app.ai_avoid))
check('人机悔棋后棋盘复原',
      sum(1 for r in range(10) for c in range(9) if app.state.board[r][c]) == 32)

# --- 提示 ----------------------------------------------------------------
app.request_hint()
t0 = time.time()
while app.hint_move is None and time.time() - t0 < 10:
    time.sleep(0.05)
check('提示功能给出着法', app.hint_move is not None, str(app.hint_move))

# 提示单独一个弹窗，横幅上不再冒「提示：」这种小字
check('提示弹出独立窗口', app.hint_page is True)
check('提示窗口有着法文字', bool(app.hint_text), repr(app.hint_text))
check('横幅不再显示提示小字', '提示' not in app.sub_text(), repr(app.sub_text()))
check('提示窗口在屏幕内',
      app.layout.hint_box.left >= 0 and app.layout.hint_box.right <= app.layout.w
      and app.layout.hint_box.bottom <= app.layout.h, str(app.layout.hint_box))
check('提示窗口有按钮', app.layout.hint_btn.width > 0)
app.draw()
pygame.image.save(app.screen, os.path.join(TMP, 'xq_hint.png'))
check('提示窗口截图已生成', os.path.exists(os.path.join(TMP, 'xq_hint.png')))
# 弹窗开着的时候点棋盘不会落子
before = len(app.state.history)
app.on_left_click((BX(1), BY(7)))
check('提示窗口开着点棋盘不落子', len(app.state.history) == before)
# 点「知道了」关掉
app.on_left_click(app.layout.hint_btn.center)
check('点知道了关掉提示窗口', app.hint_page is False)
# Esc 也能关
app.request_hint()
check('再按提示又弹出窗口', app.hint_page is True)
app.handle_event(pygame.event.Event(pygame.KEYDOWN, {'key': pygame.K_ESCAPE,
                                                       'mod': 0, 'unicode': '',
                                                       'scancode': 0}))
check('Esc 关掉提示窗口', app.hint_page is False)

# --- 横幅提示文案 --------------------------------------------------------
check('横幅显示轮次', '你的回合' in app.turn_text() or '电脑回合' in app.turn_text(),
      app.turn_text())
check('横幅有副标题', bool(app.sub_text()), repr(app.sub_text()))
check('提示文字在暂停面板里放得下',
      max(app.fonts.get(app.layout.f_tip).render(t, True, (0, 0, 0)).get_width()
          for t in ('左键选子落子 · 右键取消 · Esc 打开/关闭本菜单',
                    'R 新局 · U 悔棋 · H 提示 · S 保存 · L 读取 · F 全屏'))
      <= app.layout.pause_box.width - 56)
check('按钮都在画布内',
      all(b['rect'].right <= app.layout.w and b['rect'].bottom <= app.layout.h
          for b in app.pause_buttons))

# --- 将军（黑方可以吃车，故不是绝杀）--------------------------------------
app.new_game()
app.mode = 'pvp'
setpos(app, [(0, 4, 'K', BLACK), (9, 3, 'K', RED), (2, 4, 'R', RED)], RED)
app.apply_move((2, 4, 1, 4))
check('检测到将军', app.status == '将军！', repr(app.status))
check('将军时黑方被将', app.state.in_check(BLACK))
check('将军后游戏继续', app.result is None, str(app.result))
app.draw(); pygame.image.save(app.screen, os.path.join(TMP, 'xq_check.png'))

# --- 将死 ----------------------------------------------------------------
app.new_game()
app.mode = 'pvp'
setpos(app, [(0, 4, 'K', BLACK), (9, 4, 'K', RED), (0, 0, 'R', RED),
              (2, 5, 'R', RED)], RED)
app.apply_move((2, 5, 2, 4))
check('检测到将死', app.result is not None and app.result[0] == 'red_win', str(app.result))
check('将死提示文案', app.status and '将死' in app.status, repr(app.status))
app.draw(); pygame.image.save(app.screen, os.path.join(TMP, 'xq_end.png'))

# --- 按钮 ----------------------------------------------------------------
app.new_game()
app.mode = 'ai'
app.on_button('level')
check('难度切换', app.difficulty == 1)
check('难度按钮文案更新', app.button_label('level', '') == '难度：简单',
      app.button_label('level', ''))
app.on_button('mode')
check('模式切换', app.mode == 'pvp')
check('模式按钮文案更新', app.button_label('mode', '') == '对战：双人',
      app.button_label('mode', ''))
app.on_button('sound')
check('音效切换', app.sounds.enabled is False)
check('音效按钮文案更新', app.button_label('sound', '') == '音效：关',
      app.button_label('sound', ''))
app.on_button('new')
check('新局重置', app.state.turn == RED and len(app.history) == 0)

# --- 全屏切换（用桩函数代替真实的 set_mode）------------------------------
saved_display = app.apply_display
app.apply_display = lambda: app.set_layout((1920, 1080))
app.on_button('full')
check('全屏按钮切换', app.fullscreen is True)
check('全屏后布局放大', app.layout.cell > lay_small.cell,
      str(app.layout.cell))
check('全屏按钮文案更新', app.button_label('full', '') == '全屏：开',
      app.button_label('full', ''))
app.on_button('full')
check('再点一次退出全屏', app.fullscreen is False)
app.apply_display = saved_display
app.set_layout(app.screen.get_size())

# --- 按钮点击（模拟真实鼠标）--------------------------------------------
app.paused = True
btn = [b for b in app.pause_buttons if b['id'] == 'undo'][0]
app.on_left_click(btn['rect'].center)
check('点击悔棋按钮不报错', app.state.turn == RED)
check('暂停时点蓝色按钮会关掉菜单', app.paused is False)
resume = [b for b in app.pause_buttons if b['id'] == 'resume'][0]
app.paused = True
app.on_left_click(resume['rect'].center)
check('点继续后关掉菜单', app.paused is False)
app.on_left_click(app.layout.pause_btn.center)
check('点顶栏按钮能打开菜单', app.paused is True)
app.on_left_click(resume['rect'].center)
check('再点一次继续能关掉菜单', app.paused is False)

# --- 暂停菜单里的蓝色按钮：点完自动关掉菜单 -------------------------------
for bid, name in (('new', '新局'), ('undo', '悔棋'), ('hint', '提示')):
    app.paused = True
    app.on_button(bid)
    check('点%s后关掉菜单' % name, app.paused is False)
app.paused = True
app.on_button('level')
check('点难度后菜单还开着', app.paused is True)
app.paused = False

# --- 棋谱记录面板 ---------------------------------------------------------
app.new_game()
app.mode = 'pvp'
app.on_left_click((BX(1), BY(7)))          # 红炮 (7,1)
app.on_left_click((BX(4), BY(7)))          # 平到中路
app.on_left_click((BX(7), BY(2)))          # 黑炮 (2,7)
app.on_left_click((BX(4), BY(2)))          # 平到中路
check('棋谱记录两条', len(app.history) == 2, str(app.history))
items = app.panel_items()
check('棋谱标出红黑方', items and items[0]['side'] == RED and items[1]['side'] == BLACK,
      str(items))
check('棋谱条目含着法', items and items[0]['note'] == '炮八平五', str(items[:1]))
check('棋谱面板在棋盘下方',
      app.layout.rec.y >= app.layout.frame_y + app.layout.frame_h)
check('棋谱面板不出屏', app.layout.rec.bottom < 1000, str(app.layout.rec.bottom))

# 多走几步，棋谱超出面板高度才能翻页
for _ in range(4):
    for (fr, fc, tr, tc) in ((9, 0, 8, 0), (0, 8, 1, 8), (8, 0, 7, 0), (1, 8, 2, 8)):
        if (fr, fc, tr, tc) in legal_moves(app.state, app.state.turn):
            app.apply_move((fr, fc, tr, tc))
            break
check('棋谱记录多手', len(app.history) >= 6, str(len(app.history)))
app.record_scroll = 0
app.scroll_record(1)
check('棋谱可向下翻', app.record_scroll > 0, str(app.record_scroll))
app.scroll_record(-1)
check('棋谱可向上翻', app.record_scroll == 0, str(app.record_scroll))

app.new_game()
check('新局清空棋谱记录', len(app.history) == 0 and len(app.panel_items()) == 0,
      str(app.history))

# --- 保存 / 读取棋局 ------------------------------------------------------
TEST_SAVE = os.path.join(TMP, 'xq_saves')
if os.path.isdir(TEST_SAVE):
    shutil.rmtree(TEST_SAVE, ignore_errors=True)
os.makedirs(TEST_SAVE, exist_ok=True)
orig_dir = app.save_dir
check('默认存档目录叫「棋局存档」',
      orig_dir and os.path.basename(orig_dir) == '棋局存档', str(orig_dir))
app.save_dir = TEST_SAVE

app.new_game()
app.mode = 'pvp'
app.on_left_click((BX(1), BY(7)))
app.on_left_click((BX(4), BY(7)))
app.on_left_click((BX(7), BY(2)))
app.on_left_click((BX(4), BY(2)))
ok = app.save_game()
check('保存棋局成功', ok, app.status)
files = [f for f in os.listdir(TEST_SAVE) if f.endswith('.json')]
check('存档文件已生成', len(files) == 1, str(files))

# 暂停菜单里的「保存」：存完直接回到棋局
app.paused = True
app.on_button('save')
check('点保存后回到棋局', app.paused is False)

# 暂停菜单里的「读取」：弹出一个单独的存档页面
app.paused = True
app.on_button('load')
check('点读取后弹出存档页面', app.save_page is True)
check('存档页面列出了这一局', len(app.save_items) >= 1, str(app.save_items))
check('存档列表显示手数', app.save_items and '手' in app.save_items[0]['info'],
      str(app.save_items[:1]))
check('存档页面在屏幕内',
      app.layout.save_box.left >= 0 and app.layout.save_box.right <= app.layout.w
      and app.layout.save_box.bottom <= app.layout.h, str(app.layout.save_box))

# 鼠标停在存档上会有提示框
rects = app.save_row_rects()
check('存档条目有位置',
      len(rects) == len(app.save_items) and rects[0].width > 0, str(rects))
pygame.mouse.set_pos(rects[0].center)
app.draw()
pygame.image.save(app.screen, os.path.join(TMP, 'xq_savepage.png'))
check('读取页面截图已生成',
      os.path.exists(os.path.join(TMP, 'xq_savepage.png')))

# 点存档条目：读进来并且关掉菜单
app.on_left_click(rects[0].center)
check('点存档后关掉页面', app.save_page is False)
check('点存档后回到棋局', app.paused is False)
check('读取后棋盘复原',
      app.state.board[7][4] is not None and app.state.board[2][4] is not None,
      str(app.state.board[7][4]))
check('读取后记录复原', len(app.history) == 2, str(app.history))
check('读取后轮次正确', app.state.turn == RED, str(app.state.turn))
check('读取后模式正确', app.mode == 'pvp', app.mode)

# 存档页面上的「返回」只回到暂停菜单
app.paused = True
app.on_button('load')
app.on_left_click(app.layout.save_back_btn.center)
check('点返回后关掉存档页面', app.save_page is False)
check('点返回后还在暂停菜单', app.paused is True)
app.paused = False

# --- 存档页面：多存档时的滚动与定位 ---------------------------------------
# 造 12 个存档，才能看出滚动条的效果
for i in range(12):
    with open(os.path.join(TEST_SAVE, 'xiangqi_2026-11-%02d_10-00-00.json'
                           % (i + 1)), 'w', encoding='utf-8') as f:
        json.dump({'version': 1, 'saved_at': '2026-11-%02d 10:00:00' % (i + 1),
                   'mode': 'ai', 'difficulty': 2, 'human_color': 1,
                   'moves': [], 'result': ''}, f, ensure_ascii=False)
app.paused = True
app.on_button('load')
check('多存档都在列表里', len(app.save_items) >= 12, str(len(app.save_items)))
check('最新的存档排在最前面',
      app.save_items and app.save_items[0].get('newest') is True,
      str(app.save_items[:1]))
check('只有第一条标着最新',
      sum(1 for it in app.save_items if it.get('newest')) == 1,
      str([it['label'] for it in app.save_items]))
check('存档一页放得下好几行',
      app.layout.save_body.height // app.layout.save_row_h >= 5,
      str(app.layout.save_body))
check('列表高度是整行的倍数',
      app.layout.save_body.height % app.layout.save_row_h == 0,
      str(app.layout.save_body.height))

# 鼠标停在标题上也能滚（不用非得指在列表里）
pygame.mouse.set_pos((app.layout.save_box.centerx, app.layout.save_title_y))
app.save_scroll = 0
app.handle_event(pygame.event.Event(pygame.MOUSEWHEEL, {'x': 0, 'y': -1}))
check('鼠标不在列表上也能滚', app.save_scroll > 0, str(app.save_scroll))
scrolled = app.save_scroll
app.handle_event(pygame.event.Event(pygame.MOUSEWHEEL, {'x': 0, 'y': 1}))
check('往上滚也能回来', app.save_scroll < scrolled, str(app.save_scroll))
app.handle_event(pygame.event.Event(pygame.MOUSEWHEEL, {'x': 0, 'y': 1}))
app.handle_event(pygame.event.Event(pygame.MOUSEWHEEL, {'x': 0, 'y': 1}))
check('滚到顶就停住了', app.save_scroll == 0, str(app.save_scroll))

# 滚到底能停，不会滚过头
app.scroll_saves(50)
check('滚到底停住', app.save_scroll == app.save_max_scroll(),
      '%s / %s' % (app.save_scroll, app.save_max_scroll()))
check('有滚动条滑块', app.save_thumb_rect() is not None)
thumb = app.save_thumb_rect()
check('滑块在轨道里',
      thumb and app.layout.save_track.top <= thumb.top
      and thumb.bottom <= app.layout.save_track.bottom, str(thumb))

# 拖着滚动条滑块往下拉，列表跟着走
app.save_scroll = 0
app.save_drag = False
app.on_left_click(thumb.center)
check('按住滑块能开始拖', app.save_drag is True)
app.handle_event(pygame.event.Event(pygame.MOUSEMOTION,
                                     {'pos': (thumb.centerx, thumb.bottom - 6),
                                      'rel': (0, 0), 'buttons': (1, 0, 0)}))
check('拖动滑块列表跟着滚', app.save_scroll > 0, str(app.save_scroll))
app.handle_event(pygame.event.Event(pygame.MOUSEBUTTONUP,
                                     {'pos': (thumb.centerx, thumb.bottom - 6),
                                      'button': 1}))
check('松开鼠标停止拖动', app.save_drag is False)

# 拖着的时候按 Esc 关掉页面，拖动状态也要跟着清掉
app.on_left_click(thumb.center)
check('重新按住滑块', app.save_drag is True)
app.handle_event(pygame.event.Event(pygame.KEYDOWN, {'key': pygame.K_ESCAPE,
                                                       'mod': 0, 'unicode': '',
                                                       'scancode': 0}))
check('Esc 关掉读取页面', app.save_page is False)
check('关页面后不残留拖动状态', app.save_drag is False)
app.paused = True
app.on_button('load')
check('重新打开读取页面', app.save_page is True)
check('重新打开时不残留拖动状态', app.save_drag is False)

# 「回到最新」把列表拉回最上面
app.on_left_click(app.layout.save_top_btn.center)
check('点回到最新回到顶部', app.save_scroll == 0, str(app.save_scroll))
check('回到最新后页面还开着', app.save_page is True)

# 上下键也能翻
app.handle_event(pygame.event.Event(pygame.KEYDOWN, {'key': pygame.K_DOWN,
                                                       'mod': 0, 'unicode': '',
                                                       'scancode': 0}))
check('下键往下翻', app.save_scroll > 0, str(app.save_scroll))
app.handle_event(pygame.event.Event(pygame.KEYDOWN, {'key': pygame.K_UP,
                                                       'mod': 0, 'unicode': '',
                                                       'scancode': 0}))
check('上键往回翻', app.save_scroll == 0, str(app.save_scroll))

# 已经被滚出可见区域的那一行，点不到也点不中
app.scroll_saves(3)
rows = app.save_row_rects()
hidden = rows[0]
check('滚上去的行看不见了', hidden.bottom <= app.layout.save_body.y, str(hidden))
app.on_left_click(hidden.center)
check('看不见的行点不动', app.save_page is True)
app.on_left_click(app.layout.save_top_btn.center)

# 存档页面整体还在屏幕里，按钮不打架
check('两个底部按钮不重叠',
      not app.layout.save_top_btn.colliderect(app.layout.save_back_btn),
      '%s %s' % (app.layout.save_top_btn, app.layout.save_back_btn))
check('滚动条不挡着列表',
      app.layout.save_track.left >= app.layout.save_body.right,
      '%s %s' % (app.layout.save_track, app.layout.save_body))
pygame.mouse.set_pos((app.layout.save_box.centerx, app.layout.save_title_y))
app.draw()
pygame.image.save(app.screen, os.path.join(TMP, 'xq_savepage_many.png'))
check('多存档页面截图已生成',
      os.path.exists(os.path.join(TMP, 'xq_savepage_many.png')))

app.save_page = False
app.paused = False
app.save_dir = orig_dir
shutil.rmtree(TEST_SAVE, ignore_errors=True)

# --- 1920x1080 全屏截图 ---------------------------------------------------
app.new_game()
app.mode = 'ai'
app.on_left_click((BX(1), BY(7)))
app.on_left_click((BX(4), BY(7)))
app.screen = pygame.Surface((1920, 1080))
app.set_layout((1920, 1080))
app.draw()
pygame.image.save(app.screen, os.path.join(TMP, 'xq_fullscreen.png'))
check('全屏截图已生成', os.path.exists(os.path.join(TMP, 'xq_fullscreen.png')))

app.paused = True
app.draw()
pygame.image.save(app.screen, os.path.join(TMP, 'xq_pause.png'))
check('暂停界面截图已生成', os.path.exists(os.path.join(TMP, 'xq_pause.png')))

print('\nFAILURES: %d' % len(fails))
if fails:
    print('  ' + ', '.join(fails))
print('screenshots ->', TMP)
