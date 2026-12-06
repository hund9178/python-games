# -*- coding: utf-8 -*-
"""
弹球物理与速度箭头测试
==========================================
检查滚动物理、加速方向、定住蓄力和速度箭头的映射关系是否正确。

运行：
    python test_ball.py
"""
from __future__ import annotations

import math
import os
import sys

os.environ.setdefault('SDL_VIDEODRIVER', 'dummy')
os.environ.setdefault('SDL_AUDIODRIVER', 'dummy')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import pygame

pygame.init()
pygame.display.set_mode((10, 10))

import ball

fails = []


def check(name, cond, detail=''):
    print('%s %s%s' % ('[PASS]' if cond else '[FAIL]', name,
                       ('  -> ' + detail) if (detail and not cond) else ''))
    if not cond:
        fails.append(name)


def simulate(b, seconds, dt=1.0 / 60.0):
    """按固定步长推进 seconds 秒。"""
    for _ in range(int(round(seconds / dt))):
        b.update(dt)


print('=' * 60)
print('弹球物理与速度箭头测试')
print('=' * 60)

# --- 1. 球始终待在窗口和地面以内 ---
b = ball.RollingBall(None)
out_of_screen = False
below_ground = False
for _ in range(60 * 40):  # 40 秒
    b.update(1.0 / 60.0)
    if b.x - b.radius < -0.01 or b.x + b.radius > ball.WIDTH + 0.01:
        out_of_screen = True
    if b.y + b.radius > ball.HEIGHT - ball.GROUND_OFFSET + 0.01:
        below_ground = True
check('球不会飞出左右边界', not out_of_screen)
check('球不会掉到地面以下', not below_ground)

# --- 2. 摩擦会让球停下来 ---
b = ball.RollingBall(None)
simulate(b, 30)
check('摩擦足够时球会完全停下', b.speed() == 0.0, '当前速度 %.2f' % b.speed())
check('停下后不再画箭头', b.arrow_state() is None)

# --- 3. 运动中按空格加速：方向不变，速度变大 ---
b = ball.RollingBall(None)
b.vx, b.vy = 400.0, 0.0
before_dir = math.atan2(b.vy, b.vx)
before_speed = b.speed()
b.boost()
after_dir = math.atan2(b.vy, b.vx)
check('空格加速后方向保持不变',
      abs((after_dir - before_dir + math.pi) % (2 * math.pi) - math.pi) < 1e-6)
check('空格加速后速度变大', b.speed() > before_speed,
      '%.1f -> %.1f' % (before_speed, b.speed()))
check('空格加速不超过速度上限', b.speed() <= ball.MAX_SPEED + 1e-6)

# --- 4. 静止时按空格：方向随机 ---
angles = []
for _ in range(12):
    b = ball.RollingBall(None)
    b.vx = b.vy = 0.0
    b.boost()
    angles.append(math.atan2(b.vy, b.vx))
    check_range = (ball.RANDOM_SPEED[0] <= b.speed() <= ball.RANDOM_SPEED[1])
    if not check_range:
        check('静止加速后的速度在随机范围内', False, '%.1f' % b.speed())
        break
else:
    check('静止加速后的速度在随机范围内', True)
check('静止时加速的方向确实是随机的',
      len({round(a, 2) for a in angles}) > 1, '取样方向: %r' % angles)

# --- 5. R 定住：球停住，保存原来的力和方向 ---
b = ball.RollingBall(None)
b.vx, b.vy = 400.0, 0.0
b.toggle_hold()
check('按 R 后球被定住', b.held)
check('按 R 后球不动了', b.speed() == 0.0)
check('按 R 时保存了原来的力', abs(b.hold_speed - 400.0) < 1e-6,
      '保存了 %.1f' % b.hold_speed)
check('按 R 时保存了原来的方向',
      abs(b.hold_dir[0] - 1.0) < 1e-6 and abs(b.hold_dir[1]) < 1e-6)

x0, y0, held_speed = b.x, b.y, b.hold_speed
simulate(b, 3)
check('定住期间球不动', b.x == x0 and b.y == y0)
check('定住期间蓄的力不衰减', b.hold_speed == held_speed)

# --- 6. 球飞快时按 R 也应该是定住（以前这里会误触发释放） ---
b = ball.RollingBall(None)
b.vx, b.vy = 1500.0, 0.0
b.boost()  # 攒过力
b.toggle_hold()
check('球滚得飞快时按 R 也是定住', b.held)
check('飞快时定住后球不动', b.speed() == 0.0)
check('飞快时蓄力按速度上限保存', abs(b.hold_speed - ball.MAX_SPEED) < 1e-6,
      '保存了 %.1f' % b.hold_speed)

# --- 7. 定住时按空格：只加力，不会弹出去 ---
b = ball.RollingBall(None)
b.vx, b.vy = 400.0, 0.0
b.toggle_hold()
x0, y0 = b.x, b.y
b.boost()
check('定住时按空格不会把球弹出去', b.held and b.speed() == 0.0)
check('定住时按空格球也不动', b.x == x0 and b.y == y0)
check('定住时按空格蓄力增加', abs(b.hold_speed - (400.0 + ball.BOOST_ADD)) < 1e-6,
      '蓄力 %.1f' % b.hold_speed)
b.boost()
check('再按空格蓄力继续增加',
      abs(b.hold_speed - (400.0 + 2 * ball.BOOST_ADD)) < 1e-6)
check('蓄力不超过上限', b.hold_speed <= ball.MAX_SPEED + 1e-6)

# --- 8. 蓄力时箭头跟着变 ---
b = ball.RollingBall(None)
b.vx, b.vy = 200.0, 0.0
b.toggle_hold()
short_len, short_color = b.arrow_state()[1], b.arrow_state()[2]
for _ in range(3):
    b.boost()
long_len, long_color = b.arrow_state()[1], b.arrow_state()[2]
check('蓄力越多箭头越长', long_len > short_len,
      '%.1f -> %.1f' % (short_len, long_len))
check('蓄力越多箭头颜色越深', sum(long_color) < sum(short_color),
      '%r -> %r' % (short_color, long_color))
check('定住时箭头方向锁着不动',
      abs(b.arrow_state()[0] - math.atan2(b.hold_dir[1], b.hold_dir[0])) < 1e-9)

# --- 9. 定住时按 R：释放全部蓄力，飞快弹出去 ---
b = ball.RollingBall(None)
b.vx, b.vy = 400.0, 0.0
b.toggle_hold()
b.boost()
b.boost()
power = b.hold_speed
b.toggle_hold()
check('定住时按 R 会弹出去', not b.held)
check('释放的速度是蓄力的 %.1f 倍' % ball.FLING_FACTOR,
      abs(b.speed() - power * ball.FLING_FACTOR) < 1e-6, '实际 %.1f' % b.speed())
check('释放速度不超过上限', b.speed() <= ball.FLING_MAX_SPEED + 1e-6)
check('释放的速度比普通滚动快', b.speed() > 400.0)
check('释放后恢复成普通箭头颜色', b.arrow_state()[2] != ball.HOLD_COLOR)

# --- 10. 箭头指向运动方向 ---
b = ball.RollingBall(None)
b.vx, b.vy = 300.0, 400.0
ang, length, color = b.arrow_state()
check('箭头角度等于速度方向角',
      abs(ang - math.atan2(b.vy, b.vx)) < 1e-9)

# --- 11. 速度越快箭头越长 ---
lengths = []
for speed in (50.0, 300.0, 600.0, 1000.0):
    b = ball.RollingBall(None)
    b.vx, b.vy = speed, 0.0
    lengths.append(b.arrow_state()[1])
check('箭头长度随速度递增',
      lengths == sorted(lengths) and lengths[0] < lengths[-1],
      '各速度对应长度: %r' % lengths)

# --- 12. 速度越快箭头颜色越深 ---
sums = []
for speed in (50.0, 300.0, 600.0, 1000.0):
    b = ball.RollingBall(None)
    b.vx, b.vy = speed, 0.0
    c = b.arrow_state()[2]
    sums.append(sum(c))
check('箭头颜色随速度变深',
      sums == sorted(sums, reverse=True) and sums[0] > sums[-1],
      '各速度颜色亮度: %r' % sums)

# --- 13. 帧率无关：60 帧和 30 帧跑 1 秒结果接近 ---
def distance_after_one_second(dt):
    b = ball.RollingBall(None)
    b.vx, b.vy = ball.INITIAL_SPEED, 0.0
    start = b.x
    simulate(b, 1.0, dt)
    return b.x - start


d60 = distance_after_one_second(1.0 / 60.0)
d30 = distance_after_one_second(1.0 / 30.0)
check('不同帧率下滚动的距离接近',
      abs(d60 - d30) / max(d60, 1e-6) < 0.05,
      '60帧 %.1f vs 30帧 %.1f' % (d60, d30))

# --- 14. 刻度条上的竖杠跟着速度走 ---
x_slow = ball.legend_marker_x(0.0)
x_fast = ball.legend_marker_x(ball.MAX_SPEED)
x_mid = ball.legend_marker_x(ball.MAX_SPEED / 2)
check('速度为 0 时竖杠在刻度条最左端', x_slow == ball.LEGEND_X)
check('速度满格时竖杠在最右端',
      x_fast == ball.LEGEND_X + ball.LEGEND_BAR_W - 1)
check('竖杠位置随速度往右走', x_slow < x_mid < x_fast)
check('速度超过上限时竖杠不会跑出条外',
      ball.legend_marker_x(ball.MAX_SPEED * 3) == x_fast)

print()
print('=' * 60)
if fails:
    print('失败 %d 项:' % len(fails))
    for name in fails:
        print('  -', name)
    sys.exit(1)
print('全部通过')
