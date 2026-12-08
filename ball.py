import pygame
import sys
import math
import random

from uifont import Fonts
from version import caption

# 窗口大小
WIDTH, HEIGHT = 800, 600

# 颜色
WHITE = (255, 255, 255)
BLACK = (0, 0, 0)
GRAY = (50, 50, 50)
LIGHT_GRAY = (120, 120, 120)
GREEN = (0, 200, 100)
HOLD_COLOR = (255, 214, 64)  # 定住时的黄色

# 物理参数（单位：像素 / 秒，与帧率无关）
GROUND_OFFSET = 100.0     # 地面离窗口底部的距离
GRAVITY = 1600.0          # 重力加速度
INITIAL_SPEED = 800.0     # 初始滚动速度
MAX_SPEED = 1100.0        # 普通空格加速的速度上限（已经更快时只改方向，不减速）
BOOST_ADD = 220.0         # 按空格加速时增加的速度
FLING_FACTOR = 1.5        # 释放蓄力时的爆发倍数
SPEED_SCALE_MAX = 1600.0  # 满量程：刻度条、箭头长度和颜色都以它为上限
RANDOM_SPEED = (320.0, 780.0)  # 静止时随机加速的速度范围
ROLL_FRICTION = 0.5       # 滚动摩擦：每秒保留的速度比例
BOUNCE = 0.7              # 落地反弹系数
WALL_BOUNCE = 0.82        # 撞墙反弹系数
STOP_SPEED = 25.0         # 低于该速度视为静止

# 定住（变黄）后的限时与闪烁
HOLD_MAX_TIME = 3.0       # 定住多久后自动放开（秒）
HOLD_FLASH_MIN_HZ = 2.0   # 刚定住时的闪烁频率
HOLD_FLASH_MAX_HZ = 14.0  # 快到自动放开时的闪烁频率

# 箭头参数：起点在圆心，指向滚动方向，长度/颜色表示速度
ARROW_MIN_LEN = 38.0      # 速度接近 0 时的箭头长度
ARROW_MAX_LEN = 105.0     # 速度达到满量程（SPEED_SCALE_MAX）时的箭头长度

# 右下角速度刻度条
LEGEND_BAR_W = 220
LEGEND_BAR_H = 14
LEGEND_X = WIDTH - LEGEND_BAR_W - 30
LEGEND_Y = HEIGHT - 60
SPEED_STOPS = (            # 速度 → 颜色：越快颜色越深（浅绿 → 橙 → 深红）
    (0.0, (150, 240, 160)),
    (0.5, (255, 170, 50)),
    (1.0, (150, 15, 15)),
)
HOLD_STOPS = (             # 蓄力 → 颜色：越蓄越深（淡黄 → 橙 → 深红）
    (0.0, (255, 245, 190)),
    (0.5, (255, 190, 60)),
    (1.0, (170, 30, 30)),
)


def ramp_color(stops, t):
    """在几个色标之间插值取色，t 为 0~1，越大颜色越深。"""
    t = max(0.0, min(1.0, t))
    for i in range(len(stops) - 1):
        t0, c0 = stops[i]
        t1, c1 = stops[i + 1]
        if t <= t1:
            k = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
            return tuple(int(c0[j] + (c1[j] - c0[j]) * k) for j in range(3))
    return stops[-1][1]


def speed_color(t):
    """按速度比例取颜色，t 为 0~1，越大颜色越深。"""
    return ramp_color(SPEED_STOPS, t)


def hold_color(t):
    """按蓄力比例取颜色，t 为 0~1，越大颜色越深。"""
    return ramp_color(HOLD_STOPS, t)


def direction_name(dx, dy):
    """把方向向量翻译成「左上 / 右下」这类说法，同时返回角度。"""
    deg = math.degrees(math.atan2(dy, dx)) % 360.0
    names = ('右', '右下', '下', '左下', '左', '左上', '上', '右上')
    return names[int((deg + 22.5) // 45) % 8], deg


class RollingBall:
    """在地面上滚动的球，带速度箭头。

    按键：
      空格  朝鼠标方向加速；定住时只加力（蓄力），球不会被弹出去
      R     滚动时把球定住（变黄，锁住方向，保存当前的力）；
            定住时释放全部蓄力，球飞快弹出去
    """

    def __init__(self, screen):
        self.screen = screen
        self.radius = 25
        self.x = 100.0
        self.y = HEIGHT - GROUND_OFFSET - self.radius  # 初始放在地面
        self.vx = INITIAL_SPEED  # 水平速度 (像素/秒)
        self.vy = 0.0            # 垂直速度 (像素/秒)
        self.angle = 0.0         # 圆球的滚动角度
        # --- 定住 / 蓄力 ---
        self.held = False           # 球是否被定住
        self.hold_speed = 0.0       # 蓄了多少力（速度大小）
        self.hold_dir = (1.0, 0.0)  # 定住时锁住的方向
        self.hold_time = 0.0        # 已经定住多久（秒），到点自动放开
        self.flash_phase = 0.0      # 闪烁的相位，累加出来的，实际频率才准
        self.fling_flash = 0.0      # 弹出去时的特效
        self.clock_time = 0.0

    def speed(self):
        """球现在的实际速度。定住时球没在动，速度是 0。"""
        if self.held:
            return 0.0
        return math.hypot(self.vx, self.vy)

    def stored_speed(self):
        """定住时是蓄了多少力，平时就是当前速度。"""
        return self.hold_speed if self.held else self.speed()

    def boost(self, target=None):
        """空格：朝鼠标方向加速。target 是鼠标位置。

        定住时只是加力，球不动；滚动时把速度方向掰向鼠标。
        """
        if self.held:
            self.hold_speed = min(self.hold_speed + BOOST_ADD, SPEED_SCALE_MAX)
            return

        speed = self.speed()
        ux, uy = self._direction_to(target)
        if speed > STOP_SPEED:
            # 速度已经超过普通加速上限（比如刚弹飞出去）时，加速只改方向，
            # 不能反而把球拖慢
            new_speed = min(speed + BOOST_ADD, max(MAX_SPEED, speed))
        else:
            # 完全静止：朝着鼠标弹出去，速度随机
            new_speed = random.uniform(*RANDOM_SPEED)
        self.vx, self.vy = ux * new_speed, uy * new_speed

    def _direction_to(self, target):
        """朝目标（鼠标）方向的单位向量；目标就在球心时保持原来的方向。"""
        if target is not None:
            dx = target[0] - self.x
            dy = target[1] - self.y
            dist = math.hypot(dx, dy)
            if dist > 1e-6:
                return dx / dist, dy / dist

        speed = self.speed()
        if speed > STOP_SPEED:
            return self.vx / speed, self.vy / speed
        ang = random.uniform(0.0, math.tau)
        return math.cos(ang), math.sin(ang)

    def toggle_hold(self):
        """R：滚动时把球定住（变黄），定住时释放全部蓄力弹飞出去。"""
        if self.held:
            self.fling()
            return

        # 定住球，锁住方向，保存当前的力当底子
        speed = self.speed()
        if speed > STOP_SPEED:
            self.hold_speed = min(speed, SPEED_SCALE_MAX)
            self.hold_dir = (self.vx / speed, self.vy / speed)
        else:
            self.hold_speed = 0.0
            self.hold_dir = (1.0, 0.0)
        self.held = True
        self.hold_time = 0.0
        self.flash_phase = 0.0
        self.vx = self.vy = 0.0

    def fling(self):
        """释放全部蓄力，球飞快弹出去。定住超时会自动调用。"""
        speed = self.hold_speed
        ux, uy = self.hold_dir
        if speed > STOP_SPEED:
            speed = min(speed * FLING_FACTOR, SPEED_SCALE_MAX)
        else:
            # 停稳以后才放开：随机方向弹出去
            ang = random.uniform(0.0, math.tau)
            ux, uy = math.cos(ang), math.sin(ang)
            speed = random.uniform(*RANDOM_SPEED)
        self.vx, self.vy = ux * speed, uy * speed
        self.held = False
        self.hold_time = 0.0
        self.flash_phase = 0.0
        self.fling_flash = 1.0

    def hold_left(self):
        """还能定住多久（秒），到 0 就自动放开。"""
        return max(0.0, HOLD_MAX_TIME - self.hold_time)

    def flash_hz(self):
        """当前的闪烁频率（Hz），定住越久闪得越快。"""
        t = min(1.0, self.hold_time / HOLD_MAX_TIME)
        return HOLD_FLASH_MIN_HZ + (HOLD_FLASH_MAX_HZ - HOLD_FLASH_MIN_HZ) * t

    def flash_factor(self):
        """定住时的闪烁亮度 0~1，闪烁频率随定住时间越来越快。"""
        if not self.held:
            return 1.0
        return 1.0 if self.flash_phase < 0.5 else 0.2

    def update(self, dt):
        """按时间步长 dt（秒）推进物理，帧率变化不影响手感。"""
        self.clock_time += dt
        if self.fling_flash > 0:
            self.fling_flash = max(0.0, self.fling_flash - dt * 2.5)

        if self.held:
            # 定住时球不动，蓄的力也不衰减；时间到了自动放开
            self.hold_time += dt
            # 相位按当前频率累加，闪烁的快慢才和 flash_hz() 一致
            self.flash_phase = (self.flash_phase + self.flash_hz() * dt) % 1.0
            if self.hold_time >= HOLD_MAX_TIME:
                self.fling()
            return

        # 重力
        self.vy += GRAVITY * dt

        # 位置
        self.x += self.vx * dt
        self.y += self.vy * dt

        # 地面：落地反弹并承受滚动摩擦
        ground_y = HEIGHT - GROUND_OFFSET
        on_ground = False
        if self.y + self.radius >= ground_y:
            self.y = ground_y - self.radius
            on_ground = True
            if self.vy > 0:
                self.vy = -self.vy * BOUNCE
                if abs(self.vy) < 60.0:
                    self.vy = 0.0
            self.vx *= ROLL_FRICTION ** dt

        # 左右墙壁反弹
        if self.x + self.radius >= WIDTH:
            self.x = WIDTH - self.radius
            self.vx = -abs(self.vx) * WALL_BOUNCE
        elif self.x - self.radius <= 0:
            self.x = self.radius
            self.vx = abs(self.vx) * WALL_BOUNCE

        # 地面上慢下来以后彻底停住
        if on_ground and self.speed() < STOP_SPEED:
            self.vx = 0.0
            self.vy = 0.0

        # 滚动角度：弧长 = 半径 * 角度
        self.angle += (self.vx / self.radius) * dt

    def arrow_state(self):
        """箭头的几何信息：(方向角, 长度, 颜色)。没有速度时返回 None。"""
        if self.held:
            # 定住时画的是蓄了多少力，方向锁死，长度和颜色随蓄力变化
            if self.hold_speed <= STOP_SPEED:
                return None
            t = min(1.0, self.hold_speed / SPEED_SCALE_MAX)
            ang = math.atan2(self.hold_dir[1], self.hold_dir[0])
            length = ARROW_MIN_LEN + (ARROW_MAX_LEN - ARROW_MIN_LEN) * t
            return ang, length, hold_color(t)

        speed = self.speed()
        if speed <= STOP_SPEED:
            return None
        t = min(1.0, speed / SPEED_SCALE_MAX)
        ang = math.atan2(self.vy, self.vx)
        length = ARROW_MIN_LEN + (ARROW_MAX_LEN - ARROW_MIN_LEN) * t
        return ang, length, speed_color(t)

    def draw(self):
        pos = (int(self.x), int(self.y))
        if self.held:
            self._draw_held(pos)
        else:
            # 白色圆球外轮廓
            pygame.draw.circle(self.screen, WHITE, pos, self.radius)

            # 直径线，用来直观展示它确实在转动
            line_end_x = self.x + self.radius * math.cos(self.angle)
            line_end_y = self.y + self.radius * math.sin(self.angle)
            pygame.draw.line(self.screen, LIGHT_GRAY, (int(self.x), int(self.y)),
                             (int(line_end_x), int(line_end_y)), 3)

        self.draw_arrow()
        self._draw_fling_flash(pos)

    def _draw_held(self, pos):
        """定住时球变黄并不停闪烁，外面套一圈呼吸光环。"""
        factor = self.flash_factor()
        body = tuple(int(c * factor) for c in HOLD_COLOR)
        pygame.draw.circle(self.screen, body, pos, self.radius)
        pygame.draw.circle(self.screen, WHITE, pos, self.radius, 2)
        pulse = 4 + 3 * math.sin(self.clock_time * 6.0)
        pygame.draw.circle(self.screen, body, pos,
                           int(self.radius + pulse), 2)

    def _draw_fling_flash(self, pos):
        """弹出去的一瞬间扩散一圈黄环。"""
        if self.fling_flash <= 0:
            return
        radius = int(self.radius + (1.0 - self.fling_flash) * 70)
        pygame.draw.circle(self.screen, HOLD_COLOR, pos, radius, 3)

    def draw_arrow(self):
        """速度箭头：起点在圆心，指向滚动方向，长度和颜色深浅表示速度。"""
        state = self.arrow_state()
        if state is None:
            return  # 没有速度时不画箭头

        ang, length, color = state
        speed = self.stored_speed()
        t = min(1.0, speed / SPEED_SCALE_MAX)
        ux, uy = math.cos(ang), math.sin(ang)
        px, py = -uy, ux  # 垂直于箭头方向的单位向量

        shaft_w = 3.0 + 3.0 * t          # 箭杆半宽
        head_w = 9.0 + 6.0 * t           # 箭头半宽
        head_len = 14.0 + 8.0 * t        # 箭头长度
        base = length - head_len         # 箭杆与箭头相接处

        cx, cy = self.x, self.y
        pts = [
            (cx, cy),
            (cx + ux * base + px * shaft_w, cy + uy * base + py * shaft_w),
            (cx + ux * base + px * head_w, cy + uy * base + py * head_w),
            (cx + ux * length, cy + uy * length),
            (cx + ux * base - px * head_w, cy + uy * base - py * head_w),
            (cx + ux * base - px * shaft_w, cy + uy * base - py * shaft_w),
        ]
        pygame.draw.polygon(self.screen, color, pts)


def legend_marker_x(speed):
    """速度在刻度条上对应的横坐标。"""
    t = max(0.0, min(1.0, speed / SPEED_SCALE_MAX))
    return int(LEGEND_X + t * (LEGEND_BAR_W - 1))


def draw_legend(screen, small_font, speed):
    """右下角的颜色图例，竖杠标出当前速度。"""
    for i in range(LEGEND_BAR_W):
        pygame.draw.rect(screen, speed_color(i / (LEGEND_BAR_W - 1)),
                         (LEGEND_X + i, LEGEND_Y, 1, LEGEND_BAR_H))
    pygame.draw.rect(screen, LIGHT_GRAY,
                     (LEGEND_X, LEGEND_Y, LEGEND_BAR_W, LEGEND_BAR_H), 1)
    screen.blit(small_font.render("慢", True, LIGHT_GRAY),
                (LEGEND_X - 26, LEGEND_Y - 4))
    screen.blit(small_font.render("快", True, LIGHT_GRAY),
                (LEGEND_X + LEGEND_BAR_W + 6, LEGEND_Y - 4))

    # 刻度范围
    screen.blit(small_font.render("0", True, LIGHT_GRAY),
                (LEGEND_X, LEGEND_Y + LEGEND_BAR_H + 4))
    scale_text = small_font.render("%d" % int(SPEED_SCALE_MAX), True, LIGHT_GRAY)
    screen.blit(scale_text,
                (LEGEND_X + LEGEND_BAR_W - scale_text.get_width(),
                 LEGEND_Y + LEGEND_BAR_H + 4))

    # 当前速度的竖杠
    mx = legend_marker_x(speed)
    pygame.draw.rect(screen, BLACK, (mx - 3, LEGEND_Y - 6, 7, LEGEND_BAR_H + 12))
    pygame.draw.rect(screen, WHITE, (mx - 1, LEGEND_Y - 5, 3, LEGEND_BAR_H + 10))


def main():
    pygame.init()
    screen = pygame.display.set_mode((WIDTH, HEIGHT))
    pygame.display.set_caption(caption("真实物理滚球模拟"))
    clock = pygame.time.Clock()

    fonts = Fonts()
    font = fonts.get(24)
    small_font = fonts.get(18)

    ball = RollingBall(screen)
    running = True
    while running:
        # dt 用两次 tick 之间的时间，帧率变化不影响手感
        dt = clock.tick(60) / 1000.0
        dt = min(dt, 1.0 / 20.0)  # 掉帧时不要让物理跳得太离谱
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                running = False
            elif event.type == pygame.KEYDOWN:
                if event.key == pygame.K_SPACE:
                    # 朝鼠标方向加速
                    ball.boost(pygame.mouse.get_pos())
                elif event.key == pygame.K_r:
                    ball.toggle_hold()  # 定住 / 释放全部蓄力
                elif event.key == pygame.K_ESCAPE:
                    running = False

        # 更新物理状态
        ball.update(dt)

        # 绘制画面
        screen.fill(BLACK)

        # 画地面线
        ground_y = HEIGHT - GROUND_OFFSET
        pygame.draw.line(screen, GRAY, (0, ground_y), (WIDTH, ground_y), 2)

        # 画滚动的球和速度箭头
        ball.draw()

        # 绘制状态提示
        speed = ball.speed()
        if ball.held:
            speed_text = font.render(f"蓄力: {ball.hold_speed:.1f} px/s", True,
                                     HOLD_COLOR)
            dir_text = font.render(
                f"状态: 定住（{ball.hold_left():.1f} 秒后自动放开）", True,
                HOLD_COLOR)
        else:
            speed_text = font.render(f"速度: {speed:.1f} px/s", True, GREEN)
            if speed > STOP_SPEED:
                name, deg = direction_name(ball.vx, ball.vy)
                dir_text = font.render(f"方向: {name} ({deg:.0f}°)", True, WHITE)
            else:
                dir_text = font.render("方向: 静止", True, LIGHT_GRAY)
        hint_text = font.render("空格：朝鼠标方向加速（定住时只加力，不弹出去）",
                                True, GRAY)
        reset_text = font.render("R：定住球（变黄）／再按一次释放全部蓄力", True,
                                 WHITE)
        limit_text = font.render(
            f"定住最多 {HOLD_MAX_TIME:.0f} 秒，越接近放开闪得越快，超时自动弹飞",
            True, GRAY)

        screen.blit(speed_text, (20, 20))
        screen.blit(dir_text, (20, 55))
        screen.blit(hint_text, (20, 95))
        screen.blit(reset_text, (20, 130))
        screen.blit(limit_text, (20, 165))
        draw_legend(screen, small_font, ball.stored_speed())

        pygame.display.update()

    pygame.quit()
    sys.exit()


if __name__ == '__main__':
    main()
