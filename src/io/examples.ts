import { GND_PINS, GPIO_PINS, PIN_3V3 } from "../parts/esp32";
import { defaultParams, designator, getDef } from "../parts/library";
import { routeWire } from "../editor/router";
import { ecmExample } from "./ecmExample";
import { emptyCircuit, toWorld, uid, type AnalysisConfig, type Circuit, type Pt, type Rot } from "../model/types";

type PinRef = [string, number] | Pt;

export class CircuitBuilder {
  c: Circuit = emptyCircuit();
  private counts: Record<string, number> = {};

  constructor(title: string) {
    this.c.title = title;
  }

  add(type: string, x: number, y: number, o: { rot?: Rot; mirror?: boolean; name?: string; params?: Record<string, string> } = {}) {
    const def = getDef(type);
    const d = designator(type);
    if (!o.name) this.counts[d] = (this.counts[d] ?? 0) + 1;
    const id = uid("p");
    this.c.parts.push({
      id,
      type,
      name: o.name ?? `${d}${this.counts[d]}`,
      x,
      y,
      rot: o.rot ?? 0,
      mirror: o.mirror ?? false,
      params: { ...defaultParams(def), ...(o.params ?? {}) },
    });
    return id;
  }

  pin(ref: PinRef): Pt {
    if (!Array.isArray(ref)) return ref;
    const part = this.c.parts.find((p) => p.id === ref[0])!;
    return toWorld(getDef(part.type).pins[ref[1]], part);
  }

  wire(a: PinRef, b: PinRef) {
    const points = routeWire(this.c, this.pin(a), this.pin(b));
    if (!points) throw new Error("No route for a wire");
    this.c.wires.push({ id: uid("w"), points });
    return this;
  }

  /** A wire along these points exactly, where a routed one would take a detour round its neighbours. */
  line(...points: PinRef[]) {
    const at = points.map((q) => this.pin(q)).filter((q, k, all) => !k || q.x !== all[k - 1].x || q.y !== all[k - 1].y);
    this.c.wires.push({ id: uid("w"), points: at.filter((q, k) => !k || k === at.length - 1 || !((at[k - 1].x === q.x && q.x === at[k + 1].x) || (at[k - 1].y === q.y && q.y === at[k + 1].y))) });
    return this;
  }

  /** Wire a pin to the nearest grid point on wire number `wireIndex` (a T-junction). */
  tap(a: PinRef, wireIndex: number) {
    const from = this.pin(a);
    const w = this.c.wires[wireIndex];
    let best: Pt | null = null;
    let bestD = Infinity;
    for (let i = 1; i < w.points.length; i++) {
      const p0 = w.points[i - 1];
      const p1 = w.points[i];
      const n = Math.max(Math.abs(p1.x - p0.x), Math.abs(p1.y - p0.y)) / 10;
      for (let t = 1; t < n; t++) {
        const q = { x: p0.x + Math.sign(p1.x - p0.x) * t * 10, y: p0.y + Math.sign(p1.y - p0.y) * t * 10 };
        const d = Math.abs(q.x - from.x) + Math.abs(q.y - from.y);
        if (d < bestD) {
          bestD = d;
          best = q;
        }
      }
    }
    return this.wire(a, best ?? w.points[0]);
  }

  analysis(a: Partial<AnalysisConfig> & { kind: AnalysisConfig["kind"] }) {
    this.c.analysis = { ...this.c.analysis, ...a };
    return this;
  }
}

// ---------- programs of the ESP32 examples ----------

const gpio = (n: number) => GPIO_PINS.get(n)!;
const GND_LEFT = GND_PINS[0];

const BLINK = `from machine import Pin
import time

led = Pin(2, Pin.OUT)

while True:
    led.on()
    time.sleep(0.5)
    led.off()
    time.sleep(0.5)
`;

const BUTTON = `from machine import Pin
import time

# the button connects GPIO 4 to ground: pressed reads 0
button = Pin(4, Pin.IN, Pin.PULL_UP)
led = Pin(2, Pin.OUT)

lit = False
was = 1

while True:
    now = button.value()
    if now != was:
        was = now
        if now == 0:
            lit = not lit
            led.value(lit)
            print("on" if lit else "off")
        time.sleep_ms(20)  # let the contacts stop bouncing
    time.sleep_ms(5)
`;

const NIGHT = `from machine import Pin, ADC
import time

sensor = ADC(Pin(34), atten=ADC.ATTN_11DB)  # reads up to 3.3 V
led = Pin(2, Pin.OUT)

DARK = 1200   # below this the LED goes on
LIGHT = 1600  # above this it goes off again

was = None

while True:
    level = sensor.read()  # 0 to 4095
    if level < DARK:
        led.on()
    elif level > LIGHT:
        led.off()
    if was is None or abs(level - was) > 100:
        was = level
        print("light:", level)
    time.sleep_ms(100)
`;

const THERMOMETER = `from machine import Pin, I2C
from ssd1306 import SSD1306_I2C
import time

i2c = I2C(0, scl=Pin(22), sda=Pin(21))
print("found:", [hex(a) for a in i2c.scan()])

oled = SSD1306_I2C(128, 64, i2c)

def temperature():
    high, low = i2c.readfrom_mem(0x48, 0, 2)
    raw = (high << 8 | low) >> 5
    if raw >= 1024:  # below zero
        raw -= 2048
    return raw * 0.125

while True:
    t = temperature()
    oled.fill(0)
    oled.text("Temperature", 0, 0)
    oled.text("%.1f C" % t, 0, 20)
    # a bar from 0 to 50 degrees
    oled.rect(0, 44, 128, 14, 1)
    oled.fill_rect(2, 46, int(max(0, min(50, t)) / 50 * 124), 10, 1)
    oled.show()
    time.sleep_ms(200)
`;

const ALTIMETER = `from machine import Pin, I2C
from ssd1306 import SSD1306_I2C
from bme280 import BME280
import time

i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=400000)
oled = SSD1306_I2C(128, 64, i2c)
sensor = BME280(i2c)
sea = 1013.25  # air pressure at sea level today, in hPa

while True:
    temp, hum, press = sensor.read()
    height = 44330 * (1 - (press / sea) ** 0.1903)
    oled.fill(0)
    oled.text("%6.1f C" % temp, 0, 0)
    oled.text("%6.1f %%" % hum, 0, 14)
    oled.text("%6.1f hPa" % press, 0, 28)
    oled.text("%6.0f m high" % height, 0, 48)
    oled.show()
    time.sleep_ms(200)

# file: bme280.py
import struct, time

class BME280:
    """Reads a BME280 with Bosch's formulas for whole numbers."""
    def __init__(self, i2c, addr=0x76):
        self.i2c, self.addr = i2c, addr
        a = i2c.readfrom_mem(addr, 0x88, 26)
        b = i2c.readfrom_mem(addr, 0xE1, 7)
        self.T = struct.unpack("<Hhh", a[:6])
        self.P = struct.unpack("<Hhhhhhhhh", a[6:24])
        h2, h3 = struct.unpack("<hB", b[:3])
        h4 = struct.unpack("b", b[3:4])[0] * 16 | b[4] & 15
        h5 = struct.unpack("b", b[5:6])[0] * 16 | b[4] >> 4
        self.H = (a[25], h2, h3, h4, h5, struct.unpack("b", b[6:7])[0])

    def read(self):
        """Temperature (C), humidity (%) and pressure (hPa)."""
        self.i2c.writeto_mem(self.addr, 0xF2, b"\\x01")  # humidity, one sample
        self.i2c.writeto_mem(self.addr, 0xF4, b"\\x25")  # and the others: measure once
        time.sleep_ms(10)
        d = self.i2c.readfrom_mem(self.addr, 0xF7, 8)
        adc_p = d[0] << 12 | d[1] << 4 | d[2] >> 4
        adc_t = d[3] << 12 | d[4] << 4 | d[5] >> 4
        adc_h = d[6] << 8 | d[7]
        t1, t2, t3 = self.T
        x = (adc_t >> 4) - t1
        t = (((adc_t >> 3) - (t1 << 1)) * t2 >> 11) + ((x * x >> 12) * t3 >> 14)
        return t / 5120, self.humidity(adc_h, t), self.pressure(adc_p, t)

    def pressure(self, adc, t):
        p1, p2, p3, p4, p5, p6, p7, p8, p9 = self.P
        a = t - 128000
        b = a * a * p6 + (a * p5 << 17) + (p4 << 35)
        a = (a * a * p3 >> 8) + (a * p2 << 12)
        a = ((1 << 47) + a) * p1 >> 33
        p = (((1048576 - adc) << 31) - b) * 3125 // a
        p = ((p + (p9 * (p >> 13) * (p >> 13) >> 25) + (p8 * p >> 19)) >> 8) + (p7 << 4)
        return p / 25600

    def humidity(self, adc, t):
        h1, h2, h3, h4, h5, h6 = self.H
        x = t - 76800
        y = ((x * h6 >> 10) * ((x * h3 >> 11) + 32768) >> 10) + 2097152
        x = ((adc << 14) - (h4 << 20) - h5 * x + 16384 >> 15) * (y * h2 + 8192 >> 14)
        x -= ((x >> 15) * (x >> 15) >> 7) * h1 >> 4
        return max(0, min(419430400, x)) / 4194304
`;

const POWER_METER = `from machine import Pin, I2C
from ssd1306 import SSD1306_I2C
import struct, time

INA = 0x40
i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=400000)
oled = SSD1306_I2C(128, 64, i2c)

# 0.04096 / (0.0001 A x 0.1 ohm): the current then comes in steps of 0.1 mA
i2c.writeto_mem(INA, 5, struct.pack(">H", 4096))

def read(register, form):
    return struct.unpack(form, i2c.readfrom_mem(INA, register, 2))[0]

joules = 0
last = time.ticks_ms()
while True:
    volts = (read(2, ">H") >> 3) * 0.004
    amps = read(4, ">h") * 0.0001   # with a sign: current can flow back
    watts = volts * amps
    now = time.ticks_ms()
    joules += watts * time.ticks_diff(now, last) / 1000
    last = now
    oled.fill(0)
    oled.text("%6.2f V" % volts, 0, 0)
    oled.text("%6.0f mA" % (amps * 1000), 0, 16)
    oled.text("%6.2f W" % watts, 0, 32)
    oled.text("%6.1f J" % joules, 0, 48)
    oled.show()
    time.sleep_ms(100)
`;

const CLOCK = `from machine import Pin, I2C
from ssd1306 import SSD1306_I2C
import time

RTC = 0x68
DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=400000)
oled = SSD1306_I2C(128, 64, i2c)

def number(b):  # 0x59 stands for 59
    return (b >> 4) * 10 + (b & 15)

def digits(n):  # and back
    return n // 10 << 4 | n % 10

def set_clock(year, month, day, weekday, hour, minute, second):
    parts = (second, minute, hour, weekday, day, month, year - 2000)
    i2c.writeto_mem(RTC, 0, bytes(digits(p) for p in parts))
    i2c.writeto_mem(RTC, 0x0F, b"\\x00")  # the time can be trusted now

if i2c.readfrom_mem(RTC, 0x0F, 1)[0] & 0x80:
    print("The clock was never set, or its battery ran out.")
    set_clock(2027, 1, 1, 5, 12, 0, 0)

while True:
    r = i2c.readfrom_mem(RTC, 0, 7)
    second, minute, hour = number(r[0]), number(r[1]), number(r[2] & 0x3F)
    oled.fill(0)
    oled.text("%02d:%02d:%02d" % (hour, minute, second), 32, 12)
    oled.text(DAYS[r[3] - 1], 0, 36)
    oled.text("20%02d-%02d-%02d" % (number(r[6]), number(r[5] & 0x1F), number(r[4])), 0, 50)
    oled.show()
    time.sleep_ms(200)
`;

const LEVEL = `from machine import Pin, I2C
from ssd1306 import SSD1306_I2C
import math, struct, time

MPU = 0x68
i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=400000)
oled = SSD1306_I2C(128, 64, i2c)
i2c.writeto_mem(MPU, 0x6B, b"\\x00")  # it sleeps after power-up

def tilt():
    # three numbers of 16 bits with a sign; 16384 is 1 g
    x, y, z = struct.unpack(">hhh", i2c.readfrom_mem(MPU, 0x3B, 6))
    sideways = math.degrees(math.atan2(y, z))
    forward = math.degrees(math.atan2(-x, math.sqrt(y * y + z * z)))
    return sideways, forward

def limit(v, most):
    return max(-most, min(most, int(v)))

while True:
    side, front = tilt()
    oled.fill(0)
    oled.rect(0, 0, 128, 48, 1)
    oled.rect(56, 16, 16, 16, 1)
    # like the bubble in a level, it goes to the side that is up
    x = 64 - limit(side, 58)
    y = 24 + limit(front, 18)
    oled.fill_rect(x - 4, y - 4, 8, 8, 1)
    oled.text("%d" % round(side), 0, 54)
    oled.text("%d" % round(front), 64, 54)
    oled.show()
    time.sleep_ms(50)
`;

const FAN = `from machine import Pin, ADC, PWM
import time

knob = ADC(Pin(34), atten=ADC.ATTN_11DB)
fan = PWM(Pin(18), freq=100, duty=0)

was = -100

while True:
    level = knob.read_u16()  # 0 to 65535
    fan.duty_u16(level)
    percent = level * 100 // 65535
    if abs(percent - was) >= 5:
        was = percent
        print("fan:", percent, "%")
    time.sleep_ms(50)
`;

const DRIVE = `from machine import Pin, ADC, PWM
import time

stick = ADC(Pin(34), atten=ADC.ATTN_11DB)
button = Pin(32, Pin.IN, Pin.PULL_UP)
in1 = Pin(19, Pin.OUT)
in2 = Pin(18, Pin.OUT)
speed = PWM(Pin(5), freq=100, duty=0)

def drive(percent):
    in1.value(percent > 0)
    in2.value(percent < 0)
    speed.duty_u16(abs(percent) * 65535 // 100)

def brake():
    # both ends of the motor on the same rail: it stops itself
    in1.on()
    in2.on()
    speed.duty_u16(65535)

was = None

while True:
    # the stick gives less when it is pushed up
    percent = round((32768 - stick.read_u16()) / 327.68)
    percent = max(-100, min(100, percent))
    if abs(percent) < 10:
        percent = 0  # a real stick is never quite in the middle
    if button.value() == 0:
        brake()
        now = "brake"
    else:
        drive(percent)
        now = percent
    if now != was:
        was = now
        print("motor:", now)
    time.sleep_ms(50)
`;

const ALARM = `from machine import Pin
import time

sensor = Pin(23, Pin.IN)
buzzer = Pin(18, Pin.OUT)
led = Pin(2, Pin.OUT)

count = 0
was = 0

while True:
    moved = sensor.value()
    if moved and not was:
        count += 1
        print("Movement, number", count)
    if was and not moved:
        print("All quiet")
    was = moved
    if moved:
        led.toggle()
        buzzer.value(led.value())
    else:
        led.off()
        buzzer.off()
    time.sleep_ms(200)
`;

const SERVO = `from machine import Pin, ADC, PWM
import time

knob = ADC(Pin(34), atten=ADC.ATTN_11DB)
servo = PWM(Pin(18), freq=50, duty_ns=1500000)  # 50 pulses a second

def turn(angle):
    # 0.5 ms is 0 degrees, 2.5 ms is 180
    servo.duty_ns(500000 + angle * 2000000 // 180)

was = -10

while True:
    angle = knob.read() * 180 // 4095
    if abs(angle - was) > 1:  # ignore the last bit of noise
        was = angle
        turn(angle)
        print("angle:", angle)
    time.sleep_ms(20)
`;

const HUMIDITY = `from machine import Pin
from dht import DHT22
import time

sensor = DHT22(Pin(4))
led = Pin(2, Pin.OUT)

while True:
    try:
        sensor.measure()
        t = sensor.temperature()
        h = sensor.humidity()
        led.value(h > 60)  # time to open a window
        print("%.1f C  %.0f %%" % (t, h))
    except OSError as e:
        print(e)  # a wire came loose: try again
    time.sleep(2)  # a DHT22 measures once in 2 s
`;

const STEPS = `from machine import Pin
import time

coils = [Pin(n, Pin.OUT, value=0) for n in (19, 18, 5, 17)]  # IN1 to IN4
button = Pin(4, Pin.IN, Pin.PULL_UP)
at = 0

def step(way):
    global at
    at = (at + way) % 4
    for k in range(4):
        # two coils at a time: stronger than one
        coils[k].value(k == at or k == (at + 1) % 4)
    time.sleep_ms(5)  # quicker than 2 ms, it can't follow

while True:
    way = 1 if button.value() else -1
    for i in range(128):  # 2048 steps are a turn
        step(way)
    print("a sixteenth of a turn", "on" if way > 0 else "back")
`;

const LOCK = `from machine import Pin
import time

KEYS = ("123A", "456B", "789C", "*0#D")
rows = [Pin(n, Pin.OPEN_DRAIN, value=1) for n in (23, 22, 21, 19)]
cols = [Pin(n, Pin.IN, Pin.PULL_UP) for n in (18, 5, 17, 16)]
led = Pin(2, Pin.OUT)
CODE = "1234"

def scan():
    # pull one row low at a time, and see which column follows
    for r in range(4):
        rows[r].value(0)
        for c in range(4):
            if cols[c].value() == 0:
                rows[r].value(1)
                return KEYS[r][c]
        rows[r].value(1)

typed = ""
last = None
print("Type 1234, then #")
while True:
    key = scan()
    if key and key != last:
        if key == "#":
            led.value(typed == CODE)
            print("open" if typed == CODE else "wrong code")
            typed = ""
        elif key == "*":
            typed = ""
            led.off()
            print("locked")
        else:
            typed += key
            print("*" * len(typed))
    last = key
    time.sleep_ms(20)
`;

const KNOB = `from machine import Pin, PWM
import time

clk = Pin(19, Pin.IN)
dt = Pin(18, Pin.IN)
sw = Pin(5, Pin.IN, Pin.PULL_UP)
led = PWM(Pin(2), freq=1000, duty_u16=0)
level = 0  # 0 to 20
on = True

def turned(pin):
    global level
    # CLK has just gone low: DT says which way
    level = max(0, min(20, level + (1 if dt.value() else -1)))

def pushed(pin):
    global on
    on = not on

clk.irq(turned, Pin.IRQ_FALLING)
sw.irq(pushed, Pin.IRQ_FALLING)
shown = None
while True:
    now = level if on else 0
    if now != shown:
        led.duty_u16(now * 65535 // 20)
        print("brightness", now * 5, "%")
        shown = now
    time.sleep_ms(20)
`;

const TANK = `from machine import Pin
import onewire, ds18x20, time

wire = ds18x20.DS18X20(onewire.OneWire(Pin(4)))
fan = Pin(2, Pin.OUT)
sensors = wire.scan()
print(len(sensors), "sensors on one wire")

while True:
    wire.convert_temp()  # all of them measure at once
    time.sleep_ms(750)
    temps = [wire.read_temp(rom) for rom in sensors]
    print("  ".join("%.1f C" % t for t in temps))
    fan.value(max(temps) > 30)
    time.sleep_ms(250)
`;

const WEATHER = `from machine import Pin, I2C
from i2c_lcd import I2cLcd
from dht import DHT22
import time

i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=100000)
lcd = I2cLcd(i2c, 0x27, 2, 16)
sensor = DHT22(Pin(4))

while True:
    sensor.measure()
    lcd.move_to(0, 0)  # column, line
    lcd.putstr("Temp   %5.1f %sC " % (sensor.temperature(), chr(223)))
    lcd.move_to(0, 1)
    lcd.putstr("Humid  %5.1f %%  " % sensor.humidity())
    time.sleep(2)
`;

const DIGIT = `from machine import Pin
import time

data = Pin(23, Pin.OUT)
clock = Pin(18, Pin.OUT, value=0)
latch = Pin(5, Pin.OUT, value=0)

# segments a to g of each digit: bit 0 is a, on output QA
DIGITS = (0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F)

def send(byte):
    for i in range(7, -1, -1):  # the first bit goes farthest, to QH
        data.value(byte >> i & 1)
        clock.on()
        clock.off()
    latch.on()  # now all outputs change at once
    latch.off()

n = 0
while True:
    send(DIGITS[n])
    print(n)
    n = (n + 1) % 10
    time.sleep(0.5)
`;

const PIXELS = `from machine import Pin, ADC
from neopixel import NeoPixel
import time

strip = NeoPixel(Pin(18), 8)
knob = ADC(Pin(34), atten=ADC.ATTN_11DB)

def wheel(pos):
    # a colour of the rainbow, for pos from 0 to 255
    if pos < 85:
        return 255 - pos * 3, pos * 3, 0
    if pos < 170:
        pos -= 85
        return 0, 255 - pos * 3, pos * 3
    pos -= 170
    return pos * 3, 0, 255 - pos * 3

shift = 0

while True:
    bright = knob.read() / 4095
    for i in range(len(strip)):
        r, g, b = wheel((i * 32 + shift) % 256)
        strip[i] = (int(r * bright), int(g * bright), int(b * bright))
    strip.write()  # nothing changes on the strip before this
    shift += 4
    time.sleep_ms(40)
`;

const PARKING = `from machine import Pin, Timer, time_pulse_us
import time

trig = Pin(5, Pin.OUT, value=0)
echo = Pin(18, Pin.IN)
led = Pin(2, Pin.OUT)

def distance():
    trig.on()
    time.sleep_us(10)
    trig.off()
    us = time_pulse_us(echo, 1, 30000)  # how long echo is high
    if us < 0:
        return None  # nothing in range
    return us * 0.0343 / 2  # cm: the sound goes there and back

def blink(timer):
    led.toggle()

timer = Timer(0)
was = 0

while True:
    cm = distance()
    if cm is None or cm > 150:
        timer.deinit()
        led.off()
        now = 0
    else:
        now = max(40, int(cm * 4))  # nearer blinks faster
        if abs(now - was) > 8:
            timer.init(period=now, mode=Timer.PERIODIC, callback=blink)
    if abs(now - was) > 8:
        was = now
        print("%.0f cm" % cm if cm else "nothing near")
    time.sleep_ms(60)  # let the last echo die out
`;

export interface Example {
  id: string;
  title: string;
  blurb: string;
  build(): Circuit;
}

export const EXAMPLES: Example[] = [
  {
    id: "rc-lowpass",
    title: "RC low-pass filter",
    blurb: "A 1 kHz sine through a first-order RC filter (fc ≈ 159 Hz). Switch to AC analysis to see the Bode plot.",
    build() {
      const b = new CircuitBuilder("RC low-pass filter");
      const v = b.add("vsin", 100, 200, { params: { amp: "1", freq: "1k" } });
      const r = b.add("resistor", 190, 170, { params: { R: "1k" } });
      const c = b.add("capacitor", 260, 200, { rot: 1, params: { C: "1u" } });
      const g1 = b.add("ground", 100, 260);
      const g2 = b.add("ground", 260, 260);
      b.add("vprobe", 100, 170, { name: "in" });
      b.add("vprobe", 260, 170, { name: "out" });
      b.wire([v, 0], [r, 0]).wire([r, 1], [c, 0]).wire([v, 1], [g1, 0]).wire([c, 1], [g2, 0]);
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "5m", start: "0" } }).c;
    },
  },
  {
    id: "rlc-bandpass",
    title: "Series RLC resonance",
    blurb: "AC sweep of a series RLC circuit. The output peaks at f₀ = 1/(2π√LC) ≈ 1.59 kHz.",
    build() {
      const b = new CircuitBuilder("Series RLC resonance");
      const v = b.add("vsin", 100, 200);
      const l = b.add("inductor", 170, 170, { params: { L: "10m" } });
      const c = b.add("capacitor", 260, 170, { params: { C: "1u" } });
      const r = b.add("resistor", 340, 200, { rot: 1, params: { R: "100" } });
      const g1 = b.add("ground", 100, 260);
      const g2 = b.add("ground", 340, 260);
      b.add("vprobe", 340, 170, { name: "out" });
      b.wire([v, 0], [l, 0]).wire([l, 1], [c, 0]).wire([c, 1], [r, 0]).wire([r, 1], [g2, 0]).wire([v, 1], [g1, 0]);
      return b.analysis({ kind: "ac", ac: { sweep: "dec", points: "50", fstart: "100", fstop: "100k" } }).c;
    },
  },
  {
    id: "rectifier",
    title: "Half-wave rectifier",
    blurb: "A 1N4001 diode charges a 100 µF capacitor from a 10 V, 50 Hz sine. Watch the ripple on the output.",
    build() {
      const b = new CircuitBuilder("Half-wave rectifier");
      const v = b.add("vsin", 100, 200, { params: { amp: "10", freq: "50" } });
      const d = b.add("diode", 190, 170, { params: { model: "D1N4001" } });
      const c = b.add("capacitor", 270, 200, { rot: 1, params: { C: "100u" } });
      const r = b.add("resistor", 350, 200, { rot: 1, params: { R: "1k" } });
      const g1 = b.add("ground", 100, 260);
      const g2 = b.add("ground", 270, 260);
      const g3 = b.add("ground", 350, 260);
      b.add("vprobe", 100, 170, { name: "in" });
      b.add("vprobe", 350, 170, { name: "out" });
      b.wire([v, 0], [d, 0]).wire([d, 1], [c, 0]).wire([c, 0], [r, 0]).wire([v, 1], [g1, 0]).wire([c, 1], [g2, 0]).wire([r, 1], [g3, 0]);
      return b.analysis({ kind: "tran", tran: { step: "50u", stop: "100m", start: "0" } }).c;
    },
  },
  {
    id: "led-switch",
    title: "LED with a switch",
    blurb: "Turn on live simulation, then double-click the switch to toggle the LED. Try changing the resistor.",
    build() {
      const b = new CircuitBuilder("LED with a switch");
      const v = b.add("vdc", 100, 200, { params: { V: "9" } });
      const s = b.add("switch", 170, 140, { params: { state: "closed" } });
      const r = b.add("resistor", 260, 140, { params: { R: "470" } });
      const d = b.add("led", 340, 200, { rot: 1 });
      const g1 = b.add("ground", 100, 260);
      const g2 = b.add("ground", 340, 260);
      b.wire([v, 0], [s, 0]).wire([s, 1], [r, 0]).wire([r, 1], [d, 0]).wire([d, 1], [g2, 0]).wire([v, 1], [g1, 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "lamps-fuse",
    title: "Lamps and a fuse",
    blurb: "Two 12 V, 5 W lamps draw 0.83 A through a 1 A fuse. Close the switch to add a third lamp and the fuse blows. Double-click the fuse to replace it.",
    build() {
      const b = new CircuitBuilder("Lamps and a fuse");
      const v = b.add("vdc", 100, 200, { params: { V: "12" } });
      const f = b.add("fuse", 170, 140, { params: { rating: "1" } });
      const l1 = b.add("lamp", 260, 200, { rot: 1 });
      const l2 = b.add("lamp", 340, 200, { rot: 1 });
      const s = b.add("switch", 420, 140);
      const l3 = b.add("lamp", 500, 200, { rot: 1 });
      const gs = [100, 260, 340, 500].map((x) => b.add("ground", x, 260));
      b.wire([v, 0], [f, 0]).wire([f, 1], [l1, 0]).wire([l1, 0], [l2, 0]).wire([l2, 0], [s, 0]).wire([s, 1], [l3, 0]);
      b.wire([v, 1], [gs[0], 0]).wire([l1, 1], [gs[1], 0]).wire([l2, 1], [gs[2], 0]).wire([l3, 1], [gs[3], 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "button-relay",
    title: "Push button and relay",
    blurb: "Press and hold the button: 5 V reaches the relay coil, the contact changes over, and the 12 V lamp moves from the NC side to the NO side.",
    build() {
      const b = new CircuitBuilder("Push button and relay");
      const v1 = b.add("vdc", 80, 220, { params: { V: "5" } });
      const sw = b.add("button_no", 180, 160);
      const k = b.add("relay", 300, 200);
      const v2 = b.add("vdc", 400, 300, { params: { V: "12" } });
      const lno = b.add("lamp", 440, 130, { rot: 1 });
      const lnc = b.add("lamp", 540, 170, { rot: 1 });
      const g = [
        b.add("ground", 80, 290),
        b.add("ground", 250, 290),
        b.add("ground", 440, 200),
        b.add("ground", 540, 240),
        b.add("ground", 400, 370),
      ];
      b.wire([v1, 0], [sw, 0]).wire([sw, 1], [k, 0]).wire([k, 1], [g[1], 0]).wire([v1, 1], [g[0], 0]);
      b.wire([k, 2], [lno, 0]).wire([k, 3], [lnc, 0]).wire([k, 4], [v2, 0]).wire([v2, 1], [g[4], 0]);
      b.wire([lno, 1], [g[2], 0]).wire([lnc, 1], [g[3], 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "dc-motor",
    title: "DC motor start-up",
    blurb: "A 12 V supply drives a small DC motor through a switch. Live, it spins at about 5,900 rpm and draws 0.1 A. The transient run shows the start-up surge: about 6 A at first, settling as the back-EMF builds. Try a load torque in the inspector.",
    build() {
      const b = new CircuitBuilder("DC motor start-up");
      const v = b.add("vdc", 100, 200, { params: { V: "12" } });
      const s = b.add("switch", 200, 140, { params: { state: "closed" } });
      const m = b.add("motor", 300, 200);
      const g1 = b.add("ground", 100, 270);
      const g2 = b.add("ground", 300, 270);
      b.wire([v, 0], [s, 0]).wire([s, 1], [m, 0]).wire([v, 1], [g1, 0]).wire([m, 1], [g2, 0]);
      return b.analysis({ kind: "tran", tran: { step: "100u", stop: "300m", start: "0" } }).c;
    },
  },
  {
    id: "relay-fan",
    title: "Relay-controlled cooling fan",
    blurb:
      "How a car switches its radiator fan: a small dashboard switch carries only the relay coil's 0.14 A, and the relay contact switches the motor's 4 A straight from the fused battery feed. Double-click S1 to start the fan (about 3,500 rpm). D1 clamps the coil's voltage spike at switch-off. Switch to Transient with S1 closed to see the start-up surge.",
    build() {
      const b = new CircuitBuilder("Relay-controlled cooling fan");
      const bat = b.add("battery", 80, 250, { params: { type: "lead12" } });
      const f = b.add("fuse", 170, 140, { params: { rating: "25" } });
      const s = b.add("switch", 300, 140, { name: "S1" });
      const d = b.add("diode", 370, 220, { rot: 3, params: { model: "D1N4001" } });
      const k = b.add("relay_spst", 440, 220, { params: { rcoil: "90", vpull: "7", ron: "5m" } });
      // a radiator fan: low-resistance armature, the blades' drag as load torque
      const m = b.add("motor", 580, 280, { params: { ra: "0.4", la: "0.5m", ke: "30m", j: "0.5m", b: "20u", tl: "0.12" } });
      const g = [b.add("ground", 80, 330), b.add("ground", 410, 290), b.add("ground", 580, 370)];
      b.wire([bat, 0], [f, 0]).wire([bat, 1], [g[0], 0]);
      b.wire([f, 1], [s, 0]); // fused feed to the dashboard switch
      b.wire([s, 1], [k, 0]).wire([k, 1], [g[1], 0]); // switch → coil → ground
      b.wire([d, 1], [k, 0]).wire([d, 0], [k, 1]); // flyback diode across the coil, cathode to A1
      // heavy feed for the relay contact: from the fused line, under the coil, up into COM
      const com = b.pin([k, 3]);
      b.c.wires.push({ id: uid("w"), points: [{ x: 230, y: 140 }, { x: 230, y: 340 }, { x: com.x + 30, y: 340 }, { x: com.x + 30, y: com.y }, com] });
      b.wire([k, 2], [m, 0]).wire([m, 1], [g[2], 0]); // NO → fan motor → ground
      return b.analysis({ kind: "op", tran: { step: "1m", stop: "1", start: "0" } }).c;
    },
  },
  {
    id: "wipers",
    title: "Windscreen wipers with intermittent and wipe-after-wash",
    blurb:
      "A car's complete wiper circuit: a 4-position stalk (OFF, INT, LO, HI), a self-parking two-speed motor, a 555 interval timer and a washer that triggers extra wipes. The transient run presses the wash button for 1 s: watch the pump run, the wipers sweep about three times, then park.",
    build() {
      const b = new CircuitBuilder("Windscreen wipers");
      /** a net label on a pin; `rot` 2 points the label left, 1 down, 3 up */
      const lab = (ref: PinRef, net: string, rot: Rot = 0) => {
        const at = b.pin(ref);
        b.add("label", at.x, at.y, { rot, params: { net } });
      };
      const gnd = (ref: PinRef, dy = 30) => {
        const at = b.pin(ref);
        b.wire(ref, [b.add("ground", at.x, at.y + dy), 0]);
      };

      // supply: battery → fuse → ignition switch → the switched 12V feed
      const bat = b.add("battery", 60, 200, { params: { type: "lead12" } });
      const fuse = b.add("fuse", 130, 140, { params: { rating: "15" } });
      const ign = b.add("switch", 220, 140, { name: "IGN", params: { state: "closed" } });
      b.wire([bat, 0], [fuse, 0]).wire([fuse, 1], [ign, 0]);
      gnd([bat, 1]);
      lab([ign, 1], "12V");

      // the stalk: pole A picks INT / LO / HI, pole B routes the low brush through the relay (OFF, INT, LO)
      const stalk = b.add("rotary", 400, 300, { name: "STALK", params: { names: "OFF,INT,LO,HI", pos: "1" } });
      lab([stalk, 0], "12V", 2);
      lab([stalk, 2], "INT");
      lab([stalk, 4], "HI");
      lab([stalk, 5], "LO", 2);
      b.wire([stalk, 6], [stalk, 7]).wire([stalk, 7], [stalk, 8]);
      lab([stalk, 8], "KCOM");

      // wiper relay, driven by Q1; NC feeds the low brush from the park switch, NO from 12V
      const k = b.add("relay", 640, 200, { name: "K1", params: { rcoil: "90", vpull: "7" } });
      lab([k, 0], "12V", 2);
      const dFly = b.add("diode", 560, 200, { name: "D2", rot: 3 });
      b.wire([dFly, 1], [k, 0]).wire([dFly, 0], [k, 1]);
      lab([k, 2], "12V");
      lab([k, 3], "PARK");
      lab([k, 4], "KCOM");
      const q = b.add("npn", 600, 290, { name: "Q1" });
      b.wire([k, 1], [q, 0]);
      gnd([q, 2]);
      // RB ends on Q1's base; D1 brings in the stalk's LO position
      const rb = b.add("resistor", 550, 290, { name: "RB", params: { R: "4.7k" } });
      const dLo = b.add("diode", 490, 260, { name: "D1" });
      b.wire([stalk, 3], [dLo, 0]).wire([dLo, 1], [rb, 0]);
      lab([dLo, 1], "DRV");
      const rpd = b.add("resistor", 580, 340, { name: "RPD", rot: 1, params: { R: "47k" } });
      b.wire([q, 1], [rpd, 0]);
      gnd([rpd, 1]);

      // the motor
      const m = b.add("wiper_motor", 820, 330, { name: "M1" });
      lab([m, 0], "LO", 2);
      lab([m, 1], "HI", 2);
      lab([m, 2], "PARK", 2);
      lab([m, 3], "12V", 3);
      gnd([m, 4]);

      // interval timer: a 555 powered only in INT; the diode makes the "wipe" pulse short (RA·C)
      // and the pot sets the pause (RDELAY·C)
      const u = b.add("ne555", 390, 540, { name: "U1" });
      lab([u, 7], "INT", 3);
      b.wire([u, 3], [u, 7]);
      gnd([u, 0]);
      // timing column left of the 555: RA on top, the DELAY pot (as a variable resistor) and its
      // bypass diode D3 side by side, CT at the bottom
      const ra = b.add("resistor", 220, 450, { name: "RA", rot: 1, params: { R: "10k" } });
      lab([ra, 0], "INT", 3);
      // the pot points its wiper left (tied to its top end, so it is a variable resistor)
      const delay = b.add("potentiometer", 220, 550, { name: "DELAY", rot: 3, params: { R: "220k" } });
      const dCh = b.add("diode", 100, 550, { name: "D3", rot: 1 });
      const ct = b.add("capacitor", 220, 640, { name: "CT", rot: 1, params: { C: "47u" } });
      b.wire([ra, 1], [delay, 1]).wire([u, 6], [delay, 1]).wire([dCh, 0], [delay, 1]);
      const wiperUp = { x: b.pin([delay, 2]).x, y: b.pin([delay, 1]).y };
      b.wire([delay, 2], wiperUp).wire([dCh, 1], [delay, 0]).wire([delay, 0], [ct, 0]);
      // THR and TRIG go down past the pot to the capacitor, clear of its label
      const below = { x: b.pin([u, 1]).x, y: b.pin([ct, 0]).y };
      b.wire([u, 5], [u, 1]).wire([u, 1], below).wire(below, [ct, 0]);
      gnd([ct, 1]);
      const cc = b.add("capacitor", 440, 600, { name: "CC", rot: 1, params: { C: "10n" } });
      b.wire([u, 4], [cc, 0]);
      gnd([cc, 1]);
      const dOut = b.add("diode", 500, 520, { name: "D4" });
      b.wire([u, 2], [dOut, 0]);
      lab([dOut, 1], "DRV");

      // washer: the button runs the pump and charges CW, which holds the relay in for a few wipes
      const wash = b.add("button_no", 600, 500, { name: "WASH", params: { hold: "1" } });
      lab([wash, 0], "12V", 2);
      lab([wash, 1], "WASH", 3);
      const pump = b.add("motor", 680, 560, { name: "PUMP", params: { tl: "5m" } });
      const dW = b.add("diode", 720, 500, { name: "D5" });
      b.wire([wash, 1], [dW, 0]);
      b.tap([pump, 0], b.c.wires.length - 1);
      gnd([pump, 1]);
      const cw = b.add("capacitor", 780, 530, { name: "CW", rot: 1, params: { C: "330u" } });
      const dHold = b.add("diode", 830, 500, { name: "D6" });
      b.wire([dW, 1], [cw, 0]).wire([cw, 0], [dHold, 0]);
      gnd([cw, 1]);
      lab([dHold, 1], "DRV");

      // scope probes on the signals worth plotting
      [
        ["LO", "LO brush"],
        ["PARK", "PARK"],
        ["DRV", "relay drive"],
        ["WASH", "washer"],
      ].forEach(([net, name], k) => {
        const y = 110 + k * 40;
        b.add("label", 920, y, { rot: 2, params: { net } });
        b.add("vprobe", 920, y, { name });
      });
      return b.analysis({ kind: "tran", tran: { step: "2m", stop: "8", start: "0" } }).c;
    },
  },
  {
    id: "house-wiring",
    title: "House wiring: living room, bedroom and kitchen on 220 V",
    blurb:
      "A small home on 220 V mains: a main switch, a 30 mA RCD, one breaker per room, ceiling lights, a two-way bedroom light and plugged-in appliances. Switch on everything in the kitchen and its 16 A breaker trips; make the heater faulty and see what protects you.",
    build() {
      const b = new CircuitBuilder("House wiring (220 V)");
      const lab = (ref: PinRef, net: string, rot: Rot = 0) => {
        const at = b.pin(ref);
        b.add("label", at.x, at.y, { rot, params: { net } });
      };

      // supply and consumer unit: mains → main switch → RCD (live and neutral) → power meter → busbar.
      // Neutral and earth are joined only at the supply (the ground symbol is earth).
      const mains = b.add("mains", 80, 200, { name: "MAINS", params: { V: "220", freq: "50" } });
      const main = b.add("switch", 150, 170, { name: "MAIN", params: { state: "closed" } });
      const rcd = b.add("rcd", 250, 180, { name: "RCD", params: { idn: "30m" } });
      const am = b.add("wattmeter", 330, 170, { name: "PMAIN" });
      b.wire([mains, 0], [main, 0]).wire([main, 1], [rcd, 0]).wire([rcd, 2], [am, 0]);
      const n0 = b.pin([mains, 1]);
      b.wire([mains, 1], { x: 200, y: n0.y }).wire({ x: 200, y: n0.y }, { x: 200, y: 190 }).wire({ x: 200, y: 190 }, [rcd, 1]);
      b.wire([mains, 1], [b.add("ground", n0.x, n0.y + 30), 0]);
      lab([rcd, 3], "N", 1);
      lab([am, 2], "N", 1);

      /** a lamp, or an appliance at its power factor (1: resistive; below 1: a motor, current lags) */
      type Load = { name: string; sw: string; kind: "lamp" | "appliance"; watts: number; on: boolean; pf?: number };
      /** one room: its breaker off the busbar, then a row of switched loads, each returning to N */
      const room = (y: number, cb: string, amps: string, net: string, loads: Load[]) => {
        const f = b.add("breaker", 420, y, { name: cb, params: { rating: amps, curve: "B" } });
        lab([f, 1], net, 1);
        let prev: PinRef = [f, 1];
        const refs: string[] = [];
        loads.forEach((l, k) => {
          const x = 520 + k * 90;
          const sw = b.add("switch", x, y + 30, { name: l.sw, rot: 1, params: { state: l.on ? "closed" : "open" } });
          const load =
            l.kind === "lamp"
              ? b.add("lamp", x, y + 120, { name: l.name, rot: 1, params: { V: "220", P: `${l.watts}` } })
              : b.add("appliance", x, y + 120, { name: l.name, rot: 1, params: { P: `${l.watts}`, V: "220", pf: `${l.pf ?? 1}` } });
          b.wire(prev, [sw, 0]).wire([sw, 1], [load, 0]);
          lab([load, 1], "N", 1);
          prev = [sw, 0];
          refs.push(load);
        });
        return { f, last: prev, loads: refs };
      };

      const living = room(170, "CB_LIVING", "10", "LIVING", [
        { name: "CEILING", sw: "S1", kind: "lamp", watts: 100, on: true },
        { name: "FLOORLAMP", sw: "S2", kind: "lamp", watts: 60, on: false },
        { name: "TV", sw: "PLUG1", kind: "appliance", watts: 150, on: true },
        { name: "FAN", sw: "S7", kind: "appliance", watts: 60, on: false, pf: 0.7 },
      ]);
      const bed = room(400, "CB_BED", "10", "BEDROOM", [
        { name: "BEDSIDE", sw: "S3", kind: "lamp", watts: 40, on: false },
        { name: "HEATER", sw: "PLUG2", kind: "appliance", watts: 1500, on: false },
      ]);
      const kitchen = room(630, "CB_KITCHEN", "16", "KITCHEN", [
        { name: "KLIGHT", sw: "S6", kind: "lamp", watts: 100, on: true },
        { name: "FRIDGE", sw: "PLUG3", kind: "appliance", watts: 150, on: true, pf: 0.8 },
        { name: "KETTLE", sw: "PLUG4", kind: "appliance", watts: 2000, on: false },
        { name: "MICROWAVE", sw: "PLUG5", kind: "appliance", watts: 1200, on: false, pf: 0.95 },
        { name: "TOASTER", sw: "PLUG6", kind: "appliance", watts: 900, on: false },
      ]);
      // the busbar feeds the three room breakers
      b.wire([am, 1], [living.f, 0]).wire([living.f, 0], [bed.f, 0]).wire([bed.f, 0], [kitchen.f, 0]);

      // bedroom ceiling light on two-way switches: one by the door, one by the bed
      const door = b.add("spdt", 710, 400, { name: "S4_DOOR" });
      // turned round, the bed switch has B on top: the strappers join A to B and B to A
      const bedSw = b.add("spdt", 830, 400, { name: "S5_BED", rot: 2, params: { pos: "B" } });
      b.wire(bed.last, [door, 0]).wire([door, 1], [bedSw, 2]).wire([door, 2], [bedSw, 1]);
      const bedLight = b.add("lamp", 900, 470, { name: "BEDLIGHT", rot: 1, params: { V: "220", P: "60" } });
      b.wire([bedSw, 0], [bedLight, 0]);
      lab([bedLight, 1], "N", 1);

      // an earth fault in the heater: FAULT joins its live terminal to its metal case. The case is
      // earthed through EARTH (the earth wire, 1 Ω round the fault loop); PERSON is someone touching it.
      const heater = bed.loads[1];
      const fault = b.add("switch", 670, 490, { name: "FAULT" });
      b.wire([heater, 0], [fault, 0]);
      lab([fault, 1], "CASE", 3);
      const earthWire = b.add("switch", 700, 530, { name: "EARTH", rot: 1, params: { state: "closed", ron: "1" } });
      const person = b.add("resistor", 770, 530, { name: "PERSON", rot: 1, params: { R: "1k", prated: "100" } });
      b.wire([fault, 1], [earthWire, 0]).wire([fault, 1], [person, 0]);
      for (const ref of [earthWire, person]) {
        const at = b.pin([ref, 1]);
        b.wire([ref, 1], [b.add("ground", at.x, at.y + 30), 0]);
      }

      // a voltmeter on the live busbar: 220 V RMS, and the 50 Hz waveform in a transient run
      const vm = b.add("voltmeter", 420, 80, { name: "VMAINS" });
      b.wire([vm, 0], [living.f, 0]).wire([vm, 1], [b.add("ground", 450, 110), 0]);
      lab([vm, 0], "L", 3);
      return b.analysis({ kind: "op" }).c;
    },
  },
  ecmExample,
  {
    id: "mains-surge",
    title: "Mains surge protection with a varistor",
    blurb:
      "Lightning puts a 2 kV surge on top of the mains, just as it peaks. The varistor RV1 holds what reaches the load near 800 V instead of 2.3 kV, and takes hundreds of amperes for a few dozen microseconds. Open S1 and run again to see the surge arrive whole.",
    build() {
      const b = new CircuitBuilder("Mains surge protection");
      const surge = b.add("vexp", 100, 180, { name: "SURGE", params: { v1: "0", v2: "2k", td1: "5m", tau1: "0.4u", td2: "5.003m", tau2: "68u" } });
      const mains = b.add("mains", 100, 270, { name: "MAINS", params: { V: "230", freq: "50" } });
      const r = b.add("resistor", 180, 120, { name: "RLINE", params: { R: "2", prated: "50" } });
      const f = b.add("fuse", 280, 120, { params: { rating: "10" } });
      const s = b.add("switch", 370, 190, { rot: 1, params: { state: "closed" } });
      const m = b.add("varistor", 370, 270, { rot: 1 });
      const load = b.add("resistor", 480, 220, { name: "RLOAD", rot: 1, params: { R: "100", prated: "1k" } });
      const p = b.add("vprobe", 480, 120, { name: "load" });
      const g = [100, 370, 480].map((x) => b.add("ground", x, 340));
      b.wire([surge, 1], [mains, 0]).wire([surge, 0], [r, 0]).wire([r, 1], [f, 0]);
      b.wire([f, 1], [p, 0]).wire([s, 0], { x: 370, y: 120 }).wire([s, 1], [m, 0]).wire([p, 0], [load, 0]);
      b.wire([mains, 1], [g[0], 0]).wire([m, 1], [g[1], 0]).wire([load, 1], [g[2], 0]);
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "60m", start: "0" } }).c;
    },
  },
  {
    id: "night-light",
    title: "Night light (LDR)",
    blurb: "A light-dependent resistor and a 47 kΩ resistor form a divider that drives a transistor. Select the LDR and drag its light slider down: in the dark the transistor turns on and the LED lights.",
    build() {
      const b = new CircuitBuilder("Night light (LDR)");
      const bt = b.add("battery", 80, 240, { params: { type: "pp3" } });
      const r1 = b.add("resistor", 200, 180, { rot: 1, params: { R: "47k" } });
      const ldr = b.add("ldr", 200, 270, { rot: 1, params: { light: "70" } });
      const rb = b.add("resistor", 260, 210, { name: "Rb", params: { R: "10k" } });
      const q = b.add("npn", 320, 210);
      const led = b.add("led", 330, 120, { rot: 1, params: { color: "yellow" } });
      const rl = b.add("resistor", 330, 40, { rot: 1, params: { R: "470" } });
      for (const [x, y] of [[80, 160], [200, 150], [330, 10]]) b.add("label", x, y, { params: { net: "vcc" } });
      b.wire([bt, 0], { x: 80, y: 160 }).wire([bt, 1], [b.add("ground", 80, 310), 0]);
      b.wire([r1, 1], [ldr, 0]).wire([ldr, 1], [b.add("ground", 200, 340), 0]).wire([r1, 1], [rb, 0]).wire([rb, 1], [q, 1]);
      b.wire([q, 2], [b.add("ground", 330, 290), 0]).wire([led, 1], [q, 0]).wire([rl, 1], [led, 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "temp-alarm",
    title: "Temperature alarm",
    blurb: "An NTC thermistor divider is compared with a fixed reference by an LM393 comparator, whose open-collector output switches a buzzer. Drag the thermistor's temperature above about 40 °C to sound the alarm (turn on the buzzer's Sound to hear it).",
    build() {
      const b = new CircuitBuilder("Temperature alarm");
      const v = b.add("vdc", 60, 240, { params: { V: "5" } });
      const r1 = b.add("resistor", 180, 170, { rot: 1, params: { R: "10k" } });
      const ntc = b.add("thermistor", 180, 260, { rot: 1 });
      const r3 = b.add("resistor", 280, 170, { rot: 1, params: { R: "10k" } });
      const r4 = b.add("resistor", 280, 260, { rot: 1, params: { R: "5.6k" } });
      const cmp = b.add("comparator", 400, 220);
      const bz = b.add("buzzer", 480, 150);
      for (const [x, y] of [[60, 180], [180, 140], [280, 140], [400, 160], [480, 90]]) b.add("label", x, y, { params: { net: "vcc" } });
      b.wire([v, 0], { x: 60, y: 180 }).wire([v, 1], [b.add("ground", 60, 300), 0]);
      b.wire([r1, 1], [ntc, 0]).wire([ntc, 1], [b.add("ground", 180, 330), 0]);
      b.wire([r3, 1], [r4, 0]).wire([r4, 1], [b.add("ground", 280, 330), 0]);
      b.wire([r1, 1], [cmp, 1]).wire([r3, 1], [cmp, 0]);
      b.wire([cmp, 3], { x: 400, y: 160 }).wire([cmp, 4], [b.add("ground", 400, 290), 0]);
      b.wire([bz, 0], { x: 480, y: 90 }).wire([bz, 1], [cmp, 2]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "555-blinker",
    title: "555 LED blinker",
    blurb: "A 555 timer in astable mode blinks an LED at f ≈ 1.44 / ((R1 + 2·R2)·C) ≈ 2 Hz. The transient run shows the capacitor charging between 1/3 and 2/3 of the supply and the square-wave output.",
    build() {
      const b = new CircuitBuilder("555 LED blinker");
      const bt = b.add("battery", 80, 240, { params: { type: "pp3" } });
      const u = b.add("ne555", 340, 240);
      const r1 = b.add("resistor", 220, 160, { rot: 1, params: { R: "1k" } });
      const r2 = b.add("resistor", 220, 240, { rot: 1, params: { R: "33k" } });
      const c1 = b.add("capacitor", 220, 330, { rot: 1, params: { C: "10u" } });
      const cc = b.add("capacitor", 440, 300, { rot: 1, params: { C: "10n" } });
      const r3 = b.add("resistor", 450, 220, { params: { R: "470" } });
      const led = b.add("led", 510, 260, { rot: 1, params: { color: "red" } });
      b.wire([bt, 0], [r1, 0]).wire([r1, 0], [u, 7]).wire([u, 7], [u, 3]).wire([r1, 1], [r2, 0]).wire([r1, 1], [u, 6]);
      b.wire([r2, 1], [u, 5]).wire([u, 5], [u, 1]).wire([r2, 1], [c1, 0]).wire([c1, 1], [b.add("ground", 220, 400), 0]);
      b.wire([u, 4], [cc, 0]).wire([cc, 1], [b.add("ground", 440, 370), 0]).wire([u, 0], [b.add("ground", 340, 330), 0]);
      b.wire([u, 2], [r3, 0]).wire([r3, 1], [led, 0]).wire([led, 1], [b.add("ground", 510, 330), 0]).wire([bt, 1], [b.add("ground", 80, 330), 0]);
      b.add("vprobe", 390, 220, { name: "out" });
      b.add("vprobe", 290, 260, { name: "cap" });
      return b.analysis({ kind: "tran", tran: { step: "1m", stop: "2", start: "0" } }).c;
    },
  },
  {
    id: "regulators",
    title: "Regulated supplies: 7805 and LM317",
    blurb: "A 9 V battery feeds a 7805 (fixed 5 V) and an LM317 set to 1.25 V × (1 + 390/240) ≈ 3.3 V. Note how the battery sags under the load, but both outputs hold steady.",
    build() {
      const b = new CircuitBuilder("Regulated supplies");
      const bt = b.add("battery", 60, 250, { params: { type: "pp3" } });
      const u1 = b.add("reg78", 200, 180, { params: { model: "7805" } });
      const u2 = b.add("lm317", 200, 330);
      const rl1 = b.add("resistor", 300, 220, { rot: 1, name: "RL1", params: { R: "100" } });
      const ra = b.add("resistor", 300, 360, { rot: 1, params: { R: "240" } });
      const rb = b.add("resistor", 300, 440, { rot: 1, params: { R: "390" } });
      const rl2 = b.add("resistor", 380, 380, { rot: 1, name: "RL2", params: { R: "330" } });
      b.wire([bt, 0], [u1, 0]).wire([u1, 0], [u2, 0]).wire([bt, 1], [b.add("ground", 60, 320), 0]);
      b.wire([u1, 2], [b.add("ground", 200, 250), 0]).wire([u1, 1], [rl1, 0]).wire([rl1, 1], [b.add("ground", 300, 290), 0]);
      b.wire([u2, 1], [ra, 0]).wire([ra, 1], [rb, 0]).wire([u2, 2], [ra, 1]).wire([rb, 1], [b.add("ground", 300, 510), 0]);
      b.wire([u2, 1], [rl2, 0]).wire([rl2, 1], [b.add("ground", 380, 450), 0]);
      // the real LM317 needs a capacitor on its output to stay stable
      const co = b.add("capacitor", 460, 380, { rot: 1, name: "C1", params: { C: "1u" } });
      b.wire([rl2, 0], [co, 0]).wire([co, 1], [b.add("ground", 460, 450), 0]);
      b.add("vprobe", 300, 190, { name: "5V" });
      b.add("vprobe", 380, 350, { name: "3V3" });
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "slew-rate",
    title: "Slew rate: LM741 vs TL072",
    blurb: "The same ±5 V square wave drives two voltage followers. The TL072 follows almost instantly (13 V/µs); the LM741's output ramps at about 0.5 V/µs, taking some 20 µs to swing 10 V.",
    build() {
      const b = new CircuitBuilder("Slew rate: LM741 vs TL072");
      const vp = b.add("vdc", 60, 150, { name: "VCC", params: { V: "12" } });
      const vn = b.add("vdc", 60, 330, { name: "VEE", params: { V: "12" } });
      const vin = b.add("vpulse", 160, 260, { name: "Vin", params: { v1: "-5", v2: "5", delay: "10u", rise: "10n", fall: "10n", width: "50u", period: "100u" } });
      const u1 = b.add("opamp_ic", 300, 180, { params: { model: "LM741" } });
      const u2 = b.add("opamp_ic", 300, 340, { params: { model: "TL072" } });
      for (const [x, y, net] of [[60, 110, "vcc"], [300, 120, "vcc"], [300, 280, "vcc"], [60, 380, "vee"], [300, 240, "vee"], [300, 400, "vee"]] as const)
        b.add("label", x, y, { params: { net } });
      b.wire([vp, 0], { x: 60, y: 110 }).wire([vp, 1], [b.add("ground", 60, 200), 0]);
      b.wire([vn, 1], { x: 60, y: 380 }).wire([vn, 0], { x: 60, y: 290 }).wire({ x: 60, y: 290 }, [b.add("ground", 60, 250), 0]);
      b.wire([vin, 1], [b.add("ground", 160, 320), 0]);
      b.add("label", 160, 200, { params: { net: "vin" } });
      b.wire([vin, 0], { x: 160, y: 200 });
      for (const u of [u1, u2]) {
        const ip = b.pin([u, 1]);
        b.add("label", ip.x - 30, ip.y, { params: { net: "vin" } });
        b.wire([u, 1], { x: ip.x - 30, y: ip.y }).wire([u, 2], [u, 0]);
        b.wire([u, 3], { x: 300, y: b.pin([u, 3]).y - 30 }).wire([u, 4], { x: 300, y: b.pin([u, 4]).y + 30 });
      }
      b.add("vprobe", 160, 230, { name: "in" });
      b.add("vprobe", 330, 180, { name: "LM741" });
      b.add("vprobe", 330, 340, { name: "TL072" });
      return b.analysis({ kind: "tran", tran: { step: "50n", stop: "200u", start: "0" } }).c;
    },
  },
  {
    id: "function-generator",
    title: "Square and triangle generator",
    blurb: "Two op-amps that make their own signal. The first ramps up or down, the second flips each time the ramp reaches ±5.3 V and turns it around: a triangle and a square wave of about 1 kHz, with no signal source in the circuit.",
    build() {
      const b = new CircuitBuilder("Square and triangle generator");
      const vp = b.add("vdc", 60, 140, { name: "VCC", params: { V: "12" } });
      const vn = b.add("vdc", 60, 320, { name: "VEE", params: { V: "12" } });
      b.wire([vp, 1], [b.add("ground", 60, 190), 0]).wire([vp, 0], { x: 60, y: 90 }).add("label", 60, 90, { params: { net: "vcc" } });
      b.wire([vn, 0], [b.add("ground", 110, 300), 0]).wire([vn, 1], { x: 60, y: 370 }).add("label", 60, 370, { rot: 2, params: { net: "vee" } });
      const u1 = b.add("opamp_ic", 320, 200, { name: "U1", params: { model: "TL072" } });
      const u2 = b.add("opamp_ic", 600, 200, { name: "U2", params: { model: "TL072" } });
      for (const u of [u1, u2]) {
        const x = b.pin([u, 3]).x;
        b.line([u, 3], { x, y: 150 }).add("label", x, 150, { params: { net: "vcc" } });
        b.line([u, 4], { x, y: 250 }).add("label", x, 250, { rot: 2, params: { net: "vee" } });
      }
      const r1 = b.add("resistor", 210, 190, { name: "R1", params: { R: "47k" } });
      const c1 = b.add("capacitor", 320, 90, { name: "C1", params: { C: "10n" } });
      const r2 = b.add("resistor", 460, 210, { name: "R2", params: { R: "10k" } });
      const r3 = b.add("resistor", 600, 300, { name: "R3", params: { R: "20k" } });
      b.line([r1, 1], [u1, 0]).line({ x: 260, y: 190 }, { x: 260, y: 90 }, [c1, 0]).line([c1, 1], { x: 390, y: 90 }, { x: 390, y: 200 }, [u1, 2]);
      b.line([u1, 1], { x: 280, y: 210 }, { x: 280, y: 230 }).add("ground", 280, 230);
      b.line({ x: 390, y: 200 }, { x: 390, y: 210 }, [r2, 0]).line([r2, 1], [u2, 1]);
      b.line([u2, 0], { x: 550, y: 190 }, { x: 550, y: 150 }, { x: 520, y: 150 }).add("ground", 520, 150);
      b.line({ x: 530, y: 210 }, { x: 530, y: 300 }, [r3, 0]).line([r3, 1], { x: 680, y: 300 }, { x: 680, y: 200 }, [u2, 2]);
      // the square wave goes back to drive the ramp
      b.line({ x: 680, y: 300 }, { x: 680, y: 360 }, { x: 160, y: 360 }, { x: 160, y: 190 }, [r1, 0]);
      b.line({ x: 390, y: 90 }, { x: 430, y: 90 }).add("vprobe", 430, 90, { name: "triangle" });
      b.line({ x: 680, y: 200 }, { x: 720, y: 200 }).add("vprobe", 720, 200, { name: "square" });
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "5m", start: "0" } }).c;
    },
  },
  {
    id: "rgb-mix",
    title: "RGB colour mixing",
    blurb: "Three potentiometers set the current into the red, green and blue LEDs of a common-cathode RGB LED. Drag the wiper sliders with live simulation on and watch the colour change.",
    build() {
      const b = new CircuitBuilder("RGB colour mixing");
      const v = b.add("vdc", 60, 220, { params: { V: "5" } });
      b.add("label", 60, 160, { params: { net: "vcc" } });
      b.wire([v, 0], { x: 60, y: 160 }).wire([v, 1], [b.add("ground", 60, 290), 0]);
      const led = b.add("rgbled", 400, 220);
      [["10", 100], ["60", 220], ["25", 340]].forEach(([pos, y], k) => {
        const pot = b.add("potentiometer", 160, y as number, { rot: 1, params: { R: "1k", pos: pos as string } });
        b.add("label", 160, (y as number) - 40, { params: { net: "vcc" } });
        b.wire([pot, 0], { x: 160, y: (y as number) - 40 }).wire([pot, 1], [b.add("ground", 160, (y as number) + 50), 0]);
        const r = b.add("resistor", 260, y as number, { params: { R: "100" } });
        b.wire([pot, 2], [r, 0]).wire([r, 1], [led, k]);
      });
      b.wire([led, 3], [b.add("ground", 430, 280), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "schmitt",
    title: "Schmitt trigger vs plain inverter",
    blurb: "A slow 100 Hz sine with 3 kHz noise on top feeds a plain NOT gate and a Schmitt-trigger inverter. The plain gate chatters at every crossing; the Schmitt trigger's hysteresis (2 V to 3 V) gives one clean edge each way.",
    build() {
      const b = new CircuitBuilder("Schmitt trigger vs plain inverter");
      const vs1 = b.add("vsin", 80, 260, { params: { offset: "2.5", amp: "2.4", freq: "100" } });
      const vs2 = b.add("vsin", 80, 170, { name: "Vnoise", params: { offset: "0", amp: "0.4", freq: "3k" } });
      const st = b.add("schmitt", 240, 140);
      const nt = b.add("not", 240, 240);
      b.wire([vs1, 0], [vs2, 1]).wire([vs1, 1], [b.add("ground", 80, 330), 0]);
      b.wire([vs2, 0], [st, 0]).wire([vs2, 0], [nt, 0]);
      const l1 = b.add("resistor", 310, 170, { rot: 1, name: "RL1", params: { R: "10k" } });
      const l2 = b.add("resistor", 310, 270, { rot: 1, name: "RL2", params: { R: "10k" } });
      b.wire([st, 1], [l1, 0]).wire([l1, 1], [b.add("ground", 310, 220), 0]);
      b.wire([nt, 1], [l2, 0]).wire([l2, 1], [b.add("ground", 310, 320), 0]);
      b.add("vprobe", 80, 140, { name: "in" });
      b.add("vprobe", 270, 140, { name: "schmitt" });
      b.add("vprobe", 270, 240, { name: "plain" });
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "20m", start: "0" } }).c;
    },
  },
  {
    id: "opamp-inverting",
    title: "Inverting amplifier",
    blurb: "An ideal op-amp with gain −Rf/Rin = −10. The 0.2 V input becomes a 2 V inverted output.",
    build() {
      const b = new CircuitBuilder("Inverting amplifier");
      const u = b.add("opamp", 300, 200);
      const rin = b.add("resistor", 200, 190, { name: "Rin", params: { R: "1k" } });
      const rf = b.add("resistor", 300, 130, { name: "Rf", params: { R: "10k" } });
      const v = b.add("vsin", 110, 230, { params: { amp: "0.2", freq: "1k" } });
      const g1 = b.add("ground", 110, 290);
      const g2 = b.add("ground", 250, 250);
      b.add("vprobe", 110, 200, { name: "in" });
      b.add("vprobe", 330, 200, { name: "out" });
      b.wire([rin, 1], [u, 0]).wire([v, 0], [rin, 0]).wire([v, 1], [g1, 0]).wire([u, 1], [g2, 0]);
      b.tap([rf, 0], 0).wire([rf, 1], [u, 2]);
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "3m", start: "0" } }).c;
    },
  },
  {
    id: "phase-margin",
    title: "Op-amp stability: driving a capacitor",
    blurb: "A TL072 follower with 10 nF on its output is barely stable. A loop gain probe reads its phase margin, and the resistor RISO sets it.",
    build() {
      const b = new CircuitBuilder("Op-amp stability: driving a capacitor");
      const u = b.add("opamp_ic", 300, 200, { params: { model: "TL072" } });
      const v = b.add("vpulse", 170, 240, { params: { v1: "0", v2: "0.1", delay: "1u", rise: "10n", fall: "10n", width: "10u", period: "20u" } });
      const lp = b.add("loop_probe", 300, 100);
      const riso = b.add("resistor", 410, 200, { name: "RISO", params: { R: "1" } });
      const cl = b.add("capacitor", 490, 240, { rot: 1, name: "CL", params: { C: "10n" } });
      b.wire([v, 0], [u, 1]).wire([lp, 0], [u, 0]).wire([lp, 1], [u, 2]).wire([u, 2], [riso, 0]).wire([riso, 1], [cl, 0]);
      b.wire([v, 1], [b.add("ground", 170, 300), 0]).wire([cl, 1], [b.add("ground", 490, 300), 0]);
      const rails = b.add("vsplit", 60, 220);
      b.wire([rails, 1], [b.add("ground", 90, 300), 0]);
      for (const [ref, net, rot] of [[[rails, 0], "V+", 3], [[rails, 2], "V-", 1], [[u, 3], "V+", 3], [[u, 4], "V-", 1]] as [PinRef, string, Rot][]) {
        // a little away from the pins, clear of the parts' names
        const at = b.pin(ref);
        b.wire([b.add("label", at.x, at.y + (rot === 3 ? -20 : 20), { rot, params: { net } }), 0], ref);
      }
      b.add("vprobe", 490, 200, { name: "out" });
      return b.analysis({ kind: "ac", ac: { sweep: "dec", points: "50", fstart: "10", fstop: "100Meg" }, tran: { step: "20n", stop: "20u", start: "0" } }).c;
    },
  },
  {
    id: "bjt-amp",
    title: "Common-emitter amplifier",
    blurb: "A 2N3904 biased with a voltage divider, with emitter bypass. A 10 mV input is amplified roughly 100×.",
    build() {
      const b = new CircuitBuilder("Common-emitter amplifier");
      const vcc = b.add("vdc", 60, 160, { name: "VCC", params: { V: "12" } });
      b.add("label", 60, 130, { params: { net: "vcc" } });
      const r1 = b.add("resistor", 200, 120, { rot: 1, params: { R: "47k" } });
      b.add("label", 200, 90, { params: { net: "vcc" } });
      const rc = b.add("resistor", 320, 120, { rot: 1, name: "RC", params: { R: "4.7k" } });
      b.add("label", 320, 90, { params: { net: "vcc" } });
      const q = b.add("npn", 310, 200);
      const r2 = b.add("resistor", 200, 260, { rot: 1, params: { R: "10k" } });
      const re = b.add("resistor", 320, 280, { rot: 1, name: "RE", params: { R: "1k" } });
      const ce = b.add("capacitor", 380, 280, { rot: 1, name: "CE", params: { C: "100u" } });
      const cin = b.add("capacitor", 130, 200, { name: "Cin", params: { C: "10u" } });
      const vin = b.add("vsin", 100, 260, { name: "Vin", params: { amp: "10m", freq: "1k" } });
      const cout = b.add("capacitor", 400, 160, { name: "Cout", params: { C: "10u" } });
      const rl = b.add("resistor", 460, 200, { rot: 1, name: "RL", params: { R: "10k" } });
      const grounds = [
        b.add("ground", 60, 210),
        b.add("ground", 200, 310),
        b.add("ground", 320, 330),
        b.add("ground", 100, 310),
        b.add("ground", 460, 250),
      ];
      b.add("vprobe", 100, 230, { name: "in" });
      b.add("vprobe", 430, 160, { name: "out" });
      b.wire([vcc, 1], [grounds[0], 0]);
      b.wire([r1, 1], [r2, 0]);
      const divider = b.c.wires.length - 1;
      b.wire([r2, 1], [grounds[1], 0]);
      b.tap([q, 1], divider);
      b.wire([cin, 1], b.c.wires[b.c.wires.length - 1].points.at(-1)!);
      b.wire([rc, 1], [q, 0]);
      const collector = b.c.wires.length - 1;
      b.wire([q, 2], [re, 0]);
      b.wire([re, 1], [grounds[2], 0]);
      b.wire([ce, 0], [re, 0]);
      b.wire([ce, 1], [re, 1]);
      b.wire([vin, 0], [cin, 0]);
      b.wire([vin, 1], [grounds[3], 0]);
      b.tap([cout, 0], collector);
      b.wire([cout, 1], [rl, 0]);
      b.wire([rl, 1], [grounds[4], 0]);
      return b.analysis({ kind: "tran", tran: { step: "5u", stop: "5m", start: "0" } }).c;
    },
  },
  {
    id: "cmos-inverter",
    title: "CMOS inverter transfer curve",
    blurb: "DC sweep of the input from 0 to 5 V shows the inverter's switching threshold near VDD/2.",
    build() {
      const b = new CircuitBuilder("CMOS inverter transfer curve");
      const vdd = b.add("vdc", 80, 150, { name: "VDD", params: { V: "5" } });
      b.add("label", 80, 120, { params: { net: "vdd" } });
      b.add("label", 300, 110, { params: { net: "vdd" } });
      const mp = b.add("pmos", 290, 140);
      const mn = b.add("nmos", 290, 240);
      b.add("ground", 300, 270);
      const g1 = b.add("ground", 80, 200);
      const vin = b.add("vdc", 180, 220, { name: "Vin", params: { V: "0" } });
      const g2 = b.add("ground", 180, 270);
      b.wire([vdd, 1], [g1, 0]);
      b.wire([mp, 0], [mn, 0]);
      b.wire([mp, 1], [mn, 1]);
      b.tap([vin, 0], b.c.wires.length - 1);
      b.wire([vin, 1], [g2, 0]);
      b.wire([mn, 0], { x: 370, y: 190 });
      b.add("vprobe", 370, 190, { name: "out" });
      b.add("vprobe", 180, 190, { name: "in" });
      return b.analysis({ kind: "dc", dc: { source: "Vin", start: "0", stop: "5", step: "0.02" } }).c;
    },
  },
  {
    id: "tl431-supply",
    title: "5 V supply with a TL431",
    blurb: "A TL431 and a transistor make a steady 5 V out of a supply that sags and swells between 8 and 10 V. The TL431 compares a part of the output with its own 2.5 V, and takes just enough of the transistor's base current to keep the two equal.",
    build() {
      const b = new CircuitBuilder("5 V supply with a TL431");
      const v = b.add("vsin", 100, 190, { name: "V1", params: { offset: "9", amp: "1", freq: "100" } });
      const q = b.add("npn", 280, 110, { rot: 3, name: "Q1" });
      const r1 = b.add("resistor", 200, 140, { rot: 1, name: "R1", params: { R: "1k" } });
      const u = b.add("tl431", 280, 220, { mirror: true, name: "U1" });
      const r2 = b.add("resistor", 380, 150, { rot: 1, name: "R2", params: { R: "10k" } });
      const r3 = b.add("resistor", 380, 250, { rot: 1, name: "R3", params: { R: "10k" } });
      const co = b.add("capacitor", 460, 180, { rot: 1, name: "C1", params: { C: "10u" } });
      const rl = b.add("resistor", 540, 180, { rot: 1, name: "RL", params: { R: "150" } });
      b.wire([v, 0], [q, 0]).wire([r1, 0], { x: 200, y: 100 }).wire([r1, 1], [u, 0]).wire([q, 1], [u, 0]);
      b.wire([q, 2], { x: 540, y: 100 }).wire({ x: 540, y: 100 }, [rl, 0]).wire([r2, 0], { x: 380, y: 100 }).wire([co, 0], { x: 460, y: 100 });
      b.wire([r2, 1], [r3, 0]).wire([u, 2], [r3, 0]);
      b.wire([v, 1], [b.add("ground", 100, 300), 0]).wire([u, 1], [b.add("ground", 280, 300), 0]).wire([r3, 1], [b.add("ground", 380, 300), 0]).wire([co, 1], [b.add("ground", 460, 300), 0]).wire([rl, 1], [b.add("ground", 540, 300), 0]);
      b.add("vprobe", 140, 100, { name: "in" });
      b.add("vprobe", 540, 100, { name: "out" });
      return b.analysis({ kind: "tran", tran: { step: "20u", stop: "30m", start: "0" } }).c;
    },
  },
  {
    id: "dual-supply",
    title: "Plus and minus supply",
    blurb: "Op-amps often want a supply of plus and minus. A transformer with a centre tap makes both at once: the tap is ground, and one bridge rectifier fills C1 to about +16 V and C2 to about −16 V.",
    build() {
      const b = new CircuitBuilder("Plus and minus supply");
      const v = b.add("mains", 80, 200, { name: "V1", params: { V: "230" } });
      const f = b.add("fuse", 150, 140, { params: { rating: "0.25" } });
      const t = b.add("transformer_ct", 260, 200);
      const br = b.add("bridge", 480, 200);
      b.wire([v, 0], [f, 0]).wire([f, 1], [t, 0]).wire([v, 1], [t, 1]);
      // neutral is earthed, at the substation
      b.wire([v, 1], [b.add("ground", 80, 290), 0]);
      b.wire([t, 2], [br, 0]).wire([t, 4], [br, 1]);
      b.wire([t, 3], { x: 380, y: 200 }).wire({ x: 380, y: 200 }, [b.add("ground", 380, 290), 0]);
      b.wire([br, 2], { x: 530, y: 110 }).wire({ x: 530, y: 110 }, { x: 700, y: 110 });
      b.wire([br, 3], { x: 440, y: 310 }).wire({ x: 440, y: 310 }, { x: 700, y: 310 });
      const c1 = b.add("electrolytic", 600, 160, { rot: 1, params: { C: "1000u" } });
      const c2 = b.add("electrolytic", 600, 260, { rot: 1, params: { C: "1000u" } });
      const r1 = b.add("resistor", 700, 160, { rot: 1, name: "RL1", params: { R: "150", prated: "5" } });
      const r2 = b.add("resistor", 700, 260, { rot: 1, name: "RL2", params: { R: "150", prated: "5" } });
      for (const [c, x] of [[c1, 600], [r1, 700]] as const) b.wire([c, 0], { x, y: 110 }).wire([c, 1], { x, y: 210 });
      for (const [c, x] of [[c2, 600], [r2, 700]] as const) b.wire([c, 0], { x, y: 210 }).wire([c, 1], { x, y: 310 });
      b.wire({ x: 600, y: 210 }, { x: 700, y: 210 }).wire({ x: 700, y: 210 }, { x: 760, y: 210 }).wire({ x: 760, y: 210 }, [b.add("ground", 760, 240), 0]);
      b.add("vprobe", 650, 110, { name: "plus" });
      b.add("vprobe", 650, 310, { name: "minus" });
      return b.analysis({ kind: "tran", tran: { step: "50u", stop: "200m", start: "0" } }).c;
    },
  },
  {
    id: "digit-counter",
    title: "Counting to nine",
    blurb: "A digital counter you can read. A clock makes the counter add one twice a second, the decoder turns its binary number into the segments of a digit, and an AND gate sends it back to 0 after 9. Press Running under Live values to watch it count.",
    build() {
      const b = new CircuitBuilder("Counting to nine");
      const clk = b.add("vpulse", 60, 200, { name: "CLK", params: { v1: "0", v2: "5", delay: "0.25", rise: "1u", fall: "1u", width: "0.25", period: "0.5" } });
      const u1 = b.add("counter4", 200, 190, { name: "U1" });
      const u2 = b.add("cd4511", 360, 220, { name: "U2" });
      const g = b.add("and", 200, 320, { mirror: true, name: "U3" });
      const d = b.add("seg7", 740, 220, { name: "DS1" });
      b.wire([clk, 0], [u1, 0]).wire([clk, 1], [b.add("ground", 60, 260), 0]);
      for (let k = 0; k < 4; k++) b.wire([u1, 3 + k], [u2, k]);
      // ten is 1010 in binary: bits 1 and 3
      b.wire([u1, 4], [g, 0]).wire([u1, 6], [g, 1]).wire([g, 2], [u1, 2]);
      for (let k = 0; k < 7; k++) {
        const y = 160 + 20 * k;
        const r = b.add("resistor", 450 + 70 * (k % 3), y, { name: `R${k + 1}`, params: { R: "330" } });
        // three columns leave room for their names; the outer wires turn last, so that none cross
        const turn = { x: 650 + 10 * Math.abs(k - 3), y };
        b.line([u2, 7 + k], [r, 0]).line([r, 1], turn, { x: turn.x, y: b.pin([d, k]).y }, [d, k]);
      }
      b.wire([d, 7], [b.add("ground", 740, 290), 0]);
      b.add("vprobe", 130, 160, { name: "clock" });
      return b.analysis({ kind: "tran", tran: { step: "5m", stop: "6", start: "0" } }).c;
    },
  },
  {
    id: "cable-reflections",
    title: "Reflections on a cable",
    blurb: "A signal needs time to travel along a cable: about 5 ns for each metre of coax. Here a 5 V step goes into 10 m of it, from a generator with 50 Ω inside. The run is repeated with three loads at the far end. With 50 Ω, the cable's own impedance, the step arrives after 50 ns and stays at 2.5 V. An almost open end (10 kΩ) doubles it to 5 V, and the extra 2.5 V travels back to the generator, which sees it after 100 ns. With 10 Ω the reflection is negative: the voltage at the generator drops when it returns.",
    build() {
      const b = new CircuitBuilder("Reflections on a cable");
      const v = b.add("vpulse", 80, 140, { params: { v1: "0", v2: "5", delay: "10n", rise: "1n", fall: "1n", width: "10u", period: "20u", rser: "50" } });
      const t = b.add("tline", 220, 110, { params: { Z0: "50", Td: "50n" } });
      const r = b.add("resistor", 340, 130, { rot: 1, name: "RL", params: { R: "50" } });
      b.wire([v, 0], [t, 0]).wire([t, 2], [r, 0]);
      b.wire([v, 1], { x: 80, y: 180 }).wire([t, 1], { x: 190, y: 180 }).wire([t, 3], { x: 250, y: 180 }).wire([r, 1], { x: 340, y: 180 });
      b.wire({ x: 80, y: 180 }, { x: 190, y: 180 }).wire({ x: 190, y: 180 }, { x: 250, y: 180 }).wire({ x: 250, y: 180 }, { x: 340, y: 180 });
      b.add("ground", 80, 180);
      b.add("vprobe", 130, 100, { name: "near" });
      b.add("vprobe", 290, 100, { name: "far" });
      return b.analysis({ kind: "tran", tran: { stop: "300n", step: "0.5n", start: "0" }, sweep: { on: true, part: r, param: "R", values: "10 50 10k" } }).c;
    },
  },
  {
    id: "esp32-blink",
    title: "ESP32: blink an LED",
    blurb: "The first program for any board: MicroPython switches GPIO 2 on and off, and an LED on it blinks once a second. Press Run code in the Code tab, then change the times and run it again.",
    build() {
      const b = new CircuitBuilder("ESP32: blink an LED");
      const u = b.add("esp32", 240, 220, { params: { code: BLINK } });
      const r = b.add("resistor", 380, 270, { params: { R: "330" } });
      const led = b.add("led", 450, 320, { rot: 1 });
      b.wire([u, gpio(2)], [r, 0]).wire([r, 1], [led, 0]).wire([led, 1], [b.add("ground", 450, 380), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 130, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-button",
    title: "ESP32: button and LED",
    blurb: "A button that a program reads. Each press of SW1 turns the LED on or off. The program turns on GPIO 4's pull-up, so the button needs no resistor, and waits 20 ms after each change because a real button bounces.",
    build() {
      const b = new CircuitBuilder("ESP32: button and LED");
      const u = b.add("esp32", 240, 220, { params: { code: BUTTON } });
      const sw = b.add("button_no", 420, 200, { name: "SW1" });
      const r = b.add("resistor", 380, 270, { params: { R: "330" } });
      const led = b.add("led", 450, 320, { rot: 1 });
      b.wire([u, gpio(4)], { x: 340, y: 250 }).wire({ x: 340, y: 250 }, [sw, 0]).wire([sw, 1], [b.add("ground", 510, 250), 0]);
      b.wire([u, gpio(2)], [r, 0]).wire([r, 1], [led, 0]).wire([led, 1], [b.add("ground", 450, 380), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 130, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-night-light",
    title: "ESP32: night light",
    blurb: "A light sensor and a 10 kΩ resistor give the ESP32 a voltage that falls as it gets dark. The program reads it ten times a second and lights the LED below one limit, and puts it out above another. Select the LDR and drag its light slider.",
    build() {
      const b = new CircuitBuilder("ESP32: night light");
      const u = b.add("esp32", 340, 220, { params: { code: NIGHT } });
      const ldr = b.add("ldr", 160, 140, { rot: 1, name: "LDR1", params: { light: "50" } });
      const low = b.add("resistor", 160, 240, { rot: 1, params: { R: "10k" } });
      const r = b.add("resistor", 480, 270, { params: { R: "330" } });
      const led = b.add("led", 550, 320, { rot: 1, params: { color: "yellow" } });
      b.wire([ldr, 0], { x: 160, y: 70 }).wire({ x: 160, y: 70 }, [u, PIN_3V3]);
      b.wire([ldr, 1], [low, 0]).wire([ldr, 1], [u, gpio(34)]).wire([low, 1], [b.add("ground", 160, 310), 0]);
      b.wire([u, gpio(2)], [r, 0]).wire([r, 1], [led, 0]).wire([led, 1], [b.add("ground", 550, 380), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 240, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-fan",
    title: "ESP32: fan speed with PWM",
    blurb: "A potentiometer sets the speed of a 12 V fan. The program reads it and puts a 100 Hz PWM signal on GPIO 18, and a logic-level MOSFET switches the motor with it: a pin gives 3.3 V and 40 mA at most, far too little for a motor. D1 carries the motor's current while the MOSFET is off, and Rs with Cs calm the ringing after it.",
    build() {
      const b = new CircuitBuilder("ESP32: fan speed with PWM");
      const u = b.add("esp32", 340, 270, { params: { code: FAN } });
      const pot = b.add("potentiometer", 140, 200, { rot: 3, mirror: true, name: "RV1", params: { R: "10k" } });
      const rg = b.add("resistor", 490, 260, { name: "Rg", params: { R: "220" } });
      const rpd = b.add("resistor", 550, 320, { rot: 1, name: "Rpd", params: { R: "10k" } });
      const q = b.add("nmos", 610, 260, { params: { model: "IRLZ44N" } });
      const m = b.add("motor", 620, 150, { params: { tl: "15m" } });
      const d = b.add("diode", 700, 150, { rot: 3, params: { model: "D1N5819" } });
      const rs = b.add("resistor", 780, 140, { rot: 1, name: "Rs", params: { R: "47" } });
      const cs = b.add("capacitor", 780, 220, { rot: 1, name: "Cs", params: { C: "1u" } });
      const v = b.add("vdc", 880, 180, { name: "V1", params: { V: "12" } });
      b.wire([pot, 1], { x: 140, y: 110 }).wire({ x: 140, y: 110 }, [u, PIN_3V3]).wire([pot, 0], [b.add("ground", 140, 280), 0]).wire([pot, 2], [u, gpio(34)]);
      b.wire([u, gpio(18)], [rg, 0]).wire([rg, 1], [q, 1]).wire([rpd, 0], { x: 550, y: 260 }).wire([rpd, 1], [b.add("ground", 550, 370), 0]);
      b.wire([q, 2], [b.add("ground", 620, 330), 0]).wire([m, 1], [q, 0]).wire([d, 0], [m, 1]).wire([d, 1], [m, 0]);
      b.wire([rs, 1], [cs, 0]).wire([rs, 0], [d, 1]).wire([cs, 1], [d, 0]);
      b.wire([v, 0], [rs, 0]).wire([v, 1], [b.add("ground", 880, 280), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 240, 420), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-motor",
    title: "ESP32: motor both ways",
    blurb: "A joystick drives a motor forwards and backwards. An L298N driver, U2, switches the current either way through the motor: two pins choose the direction, and PWM on EN sets the speed. Press Run code, then drag the joystick's Up to down slider. Hold the mouse on the joystick to brake.",
    build() {
      const b = new CircuitBuilder("ESP32: motor both ways");
      const u = b.add("esp32", 380, 270, { params: { code: DRIVE } });
      const j = b.add("joystick", 170, 230, { mirror: true, name: "J1", params: { y: "-60" } });
      const h = b.add("hbridge", 600, 260, { name: "U2" });
      const m = b.add("motor", 740, 260, { params: { ra: "6", la: "3m" } });
      const v = b.add("vdc", 860, 260, { name: "V1", params: { V: "9" } });
      b.wire([j, 3], [u, gpio(34)]).wire([j, 4], [u, gpio(32)]);
      const p = b.pin([j, 1]);
      b.wire([j, 0], { x: 250, y: 190 }).wire({ x: 250, y: 190 }, { x: 250, y: 130 }).wire({ x: 250, y: 130 }, { x: 280, y: 130 }).wire({ x: 280, y: 130 }, [b.add("ground", 280, 140), 0]);
      b.add("label", p.x, p.y, { params: { net: "3V3" } });
      b.add("label", 310, 180, { rot: 2, params: { net: "3V3" } });
      b.wire([u, gpio(19)], [h, 0]).wire([u, gpio(18)], [h, 1]).wire([u, gpio(5)], [h, 2]);
      b.wire([h, 5], [m, 0]).wire([h, 6], [m, 1]);
      b.wire([h, 3], { x: 600, y: 160 }).wire({ x: 600, y: 160 }, [v, 0]);
      b.wire([h, 4], [b.add("ground", 600, 340), 0]).wire([v, 1], [b.add("ground", 860, 340), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 280, 420), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-motion",
    title: "ESP32: motion alarm",
    blurb: "A motion detector gives a high signal when someone moves in front of it, and the program sounds a buzzer and flashes an LED until things have been quiet for three seconds. Press Run code, then hold the mouse on U2 to move.",
    build() {
      const b = new CircuitBuilder("ESP32: motion alarm");
      const u = b.add("esp32", 300, 230, { params: { code: ALARM } });
      const s = b.add("pir", 500, 60, { name: "U2" });
      const r = b.add("resistor", 420, 280, { params: { R: "330" } });
      const led = b.add("led", 460, 340, { rot: 1 });
      const bz = b.add("buzzer", 540, 260, { name: "BZ1" });
      b.wire([s, 1], { x: 500, y: 150 }).wire({ x: 500, y: 150 }, [u, gpio(23)]);
      b.add("label", 480, 100, { rot: 2, params: { net: "5V" } });
      b.add("label", 230, 320, { rot: 2, params: { net: "5V" } });
      b.wire([s, 2], [b.add("ground", 520, 120), 0]);
      b.wire([u, gpio(18)], [bz, 0]).wire([bz, 1], [b.add("ground", 540, 310), 0]);
      b.wire([u, gpio(2)], [r, 0]).wire([r, 1], [led, 0]).wire([led, 1], [b.add("ground", 460, 400), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 190, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-servo",
    title: "ESP32: servo and knob",
    blurb: "A potentiometer sets the angle of a small servo. The program sends the servo 50 pulses a second, and the length of each pulse is the angle: 0.5 ms for 0°, 2.5 ms for 180°. The servo gets its power from the board's 5V pin, and C1 helps out when it starts to turn. Press Run code, then drag RV1's slider.",
    build() {
      const b = new CircuitBuilder("ESP32: servo and knob");
      const u = b.add("esp32", 340, 270, { params: { code: SERVO } });
      const pot = b.add("potentiometer", 140, 200, { rot: 3, mirror: true, name: "RV1", params: { R: "10k" } });
      const m = b.add("servo", 580, 280);
      const cap = b.add("electrolytic", 460, 330, { rot: 1, params: { C: "470u" } });
      b.wire([pot, 1], { x: 140, y: 110 }).wire({ x: 140, y: 110 }, [u, PIN_3V3]).wire([pot, 0], [b.add("ground", 140, 280), 0]).wire([pot, 2], [u, gpio(34)]);
      b.wire([u, gpio(18)], [m, 2]).wire([m, 1], [cap, 0]).wire([m, 0], [b.add("ground", 540, 390), 0]).wire([cap, 1], [b.add("ground", 460, 390), 0]);
      b.add("label", 460, 280, { rot: 2, params: { net: "5V" } });
      b.add("label", 270, 360, { rot: 2, params: { net: "5V" } });
      b.wire([u, GND_LEFT], [b.add("ground", 240, 420), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-keypad",
    title: "ESP32: code lock with a keypad",
    blurb: "Type 1234 and then # on the keypad, and the LED lights. The program finds the key by pulling one row low at a time and reading the four columns. Press Run code, then hold the keys one after the other, on the schematic or in the Actions panel. The * key locks it again.",
    build() {
      const b = new CircuitBuilder("ESP32: code lock with a keypad");
      const u = b.add("esp32", 240, 240, { params: { code: LOCK } });
      const k = b.add("keypad", 540, 220);
      const r = b.add("resistor", 400, 350, { params: { R: "330" } });
      const led = b.add("led", 470, 390, { rot: 1 });
      const pins = [23, 22, 21, 19, 18, 5, 17, 16];
      // from the bottom up, so that each wire leaves room for the next
      for (const j of [0, 1, 2, 3, 7, 6, 5, 4]) b.wire([u, gpio(pins[j])], [k, j]);
      b.wire([u, gpio(2)], [r, 0]).wire([r, 1], [led, 0]).wire([led, 1], [b.add("ground", 470, 450), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 130, 400), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-encoder",
    title: "ESP32: dimmer with a rotary encoder",
    blurb: "Turn the knob, and the LED gets brighter or dimmer. Push it, and the LED goes off or on. An interrupt catches each click of the knob, and the second contact tells the program which way it went. Press Run code, then drag SW1's slider.",
    build() {
      const b = new CircuitBuilder("ESP32: dimmer with a rotary encoder");
      const u = b.add("esp32", 240, 240, { params: { code: KNOB } });
      const e = b.add("encoder", 500, 220);
      const r = b.add("resistor", 380, 340, { params: { R: "330" } });
      const led = b.add("led", 450, 380, { rot: 1 });
      [19, 18, 5].forEach((g, j) => b.wire([u, gpio(g)], [e, j]));
      b.add("label", 420, 240, { rot: 2, params: { net: "3V3" } });
      b.wire([e, 3], { x: 420, y: 240 }).wire([e, 4], [b.add("ground", 440, 290), 0]);
      b.add("label", 150, 150, { rot: 2, params: { net: "3V3" } });
      b.wire([u, PIN_3V3], { x: 150, y: 150 });
      b.wire([u, gpio(2)], [r, 0]).wire([r, 1], [led, 0]).wire([led, 1], [b.add("ground", 450, 440), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 130, 400), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-ds18b20",
    title: "ESP32: two thermometers on one wire",
    blurb: "Two DS18B20 sensors share GPIO 4, and the program tells them apart by the number each one has. The LED lights when one of them is over 30 °C. Press Run code, then drag their sliders. R1 is the pull-up that the shared wire needs.",
    build() {
      const b = new CircuitBuilder("ESP32: two thermometers on one wire");
      const u = b.add("esp32", 240, 240, { params: { code: TANK } });
      const one = b.add("ds18b20", 500, 110, { params: { temp: "21.5" } });
      const two = b.add("ds18b20", 620, 110, { params: { temp: "26" } });
      const up = b.add("resistor", 400, 160, { rot: 1, name: "R1", params: { R: "4.7k" } });
      const r = b.add("resistor", 400, 330, { name: "R2", params: { R: "330" } });
      const led = b.add("led", 470, 370, { rot: 1 });
      b.wire([up, 0], { x: 400, y: 110 });
      b.add("label", 400, 110, { rot: 3, params: { net: "3V3" } });
      b.wire([u, gpio(4)], { x: 500, y: 270 }).wire({ x: 500, y: 270 }, [one, 1]).wire([up, 1], { x: 400, y: 270 }).wire({ x: 500, y: 270 }, { x: 620, y: 270 }).wire({ x: 620, y: 270 }, [two, 1]);
      for (const [s, x] of [[one, 500], [two, 620]] as const) {
        b.wire([s, 0], [b.add("ground", x - 20, 180), 0]);
        b.wire([s, 2], { x: x + 20, y: 170 });
        b.add("label", x + 20, 170, { rot: 1, params: { net: "3V3" } });
      }
      b.add("label", 150, 150, { rot: 2, params: { net: "3V3" } });
      b.wire([u, PIN_3V3], { x: 150, y: 150 });
      b.wire([u, gpio(2)], [r, 0]).wire([r, 1], [led, 0]).wire([led, 1], [b.add("ground", 470, 430), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 130, 400), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-stepper",
    title: "ESP32: stepper motor",
    blurb: "A 28BYJ-48 stepper motor on its ULN2003 driver turns a little with each step: the program switches its four coils on in order, two at a time. Hold the button S1 and it turns back.",
    build() {
      const b = new CircuitBuilder("ESP32: stepper motor");
      const u = b.add("esp32", 240, 240, { params: { code: STEPS } });
      const m = b.add("stepper", 520, 225);
      const s = b.add("button_no", 400, 330, { rot: 1, name: "S1" });
      [19, 18, 5, 17].forEach((g, k) => b.wire([u, gpio(g)], [m, k]));
      b.wire([u, gpio(4)], [s, 0]).wire([s, 1], [b.add("ground", 400, 390), 0]);
      b.wire([m, 5], [b.add("ground", 450, 320), 0]);
      b.add("label", 520, 155, { rot: 3, params: { net: "5V" } });
      b.add("label", 170, 330, { rot: 2, params: { net: "5V" } });
      b.wire([u, GND_LEFT], [b.add("ground", 120, 400), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-humidity",
    title: "ESP32: damp room warning",
    blurb: "A DHT22 measures temperature and humidity and sends them over one wire. The program reads it every two seconds, prints the values and lights the LED above 60% humidity. Press Run code, then drag U2's humidity slider.",
    build() {
      const b = new CircuitBuilder("ESP32: damp room warning");
      const u = b.add("esp32", 240, 230, { params: { code: HUMIDITY } });
      const s = b.add("dht", 480, 130);
      const r = b.add("resistor", 400, 280, { name: "R1", params: { R: "330" } });
      const led = b.add("led", 470, 330, { rot: 1 });
      b.add("label", 420, 200, { rot: 2, params: { net: "3V3" } });
      b.add("label", 150, 120, { rot: 2, params: { net: "3V3" } });
      b.wire([u, PIN_3V3], { x: 150, y: 120 }).wire([s, 0], { x: 420, y: 200 });
      b.wire([u, gpio(4)], [s, 1]).wire([s, 2], [b.add("ground", 540, 200), 0]);
      b.wire([u, gpio(2)], [r, 0]).wire([r, 1], [led, 0]).wire([led, 1], [b.add("ground", 470, 390), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 130, 300), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-weather",
    title: "ESP32: weather on an LCD",
    blurb: "A DHT22 measures the room, and the program writes temperature and humidity on an LCD with two lines of 16 characters. Press Run code, then drag U3's sliders: the display follows every two seconds.",
    build() {
      const b = new CircuitBuilder("ESP32: weather on an LCD");
      const u = b.add("esp32", 240, 240, { params: { code: WEATHER } });
      const lcd = b.add("lcd1602", 470, 60);
      const s = b.add("dht", 680, 80);
      // GND, VCC, SDA, SCL
      b.wire([u, gpio(21)], [lcd, 2]).wire([u, gpio(22)], [lcd, 3]).wire([u, gpio(4)], [s, 1]);
      for (const [m, g, v] of [[lcd, 0, 1], [s, 2, 0]] as const) {
        const [at, up] = [b.pin([m, g]), b.pin([m, v])];
        b.wire([m, g], [b.add("ground", at.x, at.y + 20), 0]);
        b.add("label", up.x, up.y, { rot: 1, params: { net: "3V3" } });
      }
      b.add("label", 170, 150, { rot: 2, params: { net: "3V3" } });
      b.wire([u, GND_LEFT], [b.add("ground", 130, 400), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-shift-register",
    title: "ESP32: a digit on three pins",
    blurb: "A 7-segment display needs seven outputs. A 74HC595 shift register takes them one bit at a time over three wires, so the board only gives up three pins. The program sends eight bits, then a pulse on RCLK shows them all at once. Press Run code: the display counts from 0 to 9.",
    build() {
      const b = new CircuitBuilder("ESP32: a digit on three pins");
      const u = b.add("esp32", 220, 230, { params: { code: DIGIT } });
      const s = b.add("hc595", 460, 270);
      const d = b.add("seg7", 830, 240);
      b.wire([u, gpio(23)], [s, 0]);
      // the clocks, clear of each other and of the label below them
      for (const [g, pin, x, y] of [[18, 1, 320, 180], [5, 2, 340, 210]]) {
        const from = b.pin([u, gpio(g)]);
        b.wire(from, { x, y: from.y }).wire({ x, y: from.y }, { x, y }).wire({ x, y }, [s, pin]);
      }
      b.add("label", 460, 100, { params: { net: "3V3" } });
      b.wire([s, 5], { x: 460, y: 100 });
      b.add("label", 390, 270, { rot: 2, params: { net: "3V3" } });
      b.wire([s, 3], { x: 390, y: 270 });
      b.add("label", 140, 120, { rot: 2, params: { net: "3V3" } });
      b.wire([u, PIN_3V3], { x: 140, y: 120 });
      b.wire([s, 4], [b.add("ground", 400, 330), 0]).wire([s, 6], [b.add("ground", 460, 440), 0]);
      for (let k = 0; k < 7; k++) {
        const net = "abcdefg"[k];
        const y = 150 + 30 * k;
        const r = b.add("resistor", k % 2 ? 630 : 550, y, { name: `R${k + 1}`, params: { R: "330" } });
        b.wire([s, 7 + k], [r, 0]).wire([r, 1], { x: 680, y });
        b.add("label", 680, y, { params: { net } });
        // the display's pins are close together: every other label stands further out
        const at = { x: k % 2 ? 760 : 790, y: 210 + 10 * k };
        b.wire([d, k], at);
        b.add("label", at.x, at.y, { rot: 2, params: { net } });
      }
      b.wire([d, 7], [b.add("ground", 830, 300), 0]).wire([u, GND_LEFT], [b.add("ground", 120, 300), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-neopixel",
    title: "ESP32: rainbow on a NeoPixel strip",
    blurb: "Eight colour LEDs on one wire. The program works out a colour for each LED, and strip.write() sends them all. RV1 sets the brightness, and the strip's current follows it. C1 supplies the current when many LEDs light at once, and R1 protects the first LED's input. Press Run code, then drag RV1's slider.",
    build() {
      const b = new CircuitBuilder("ESP32: rainbow on a NeoPixel strip");
      const u = b.add("esp32", 340, 270, { params: { code: PIXELS } });
      const pot = b.add("potentiometer", 140, 200, { rot: 3, mirror: true, name: "RV1", params: { R: "10k" } });
      const s = b.add("neopixel", 640, 130);
      const r = b.add("resistor", 540, 280, { name: "R1", params: { R: "330" } });
      const cap = b.add("electrolytic", 540, 370, { rot: 1, params: { C: "470u" } });
      b.wire([pot, 1], { x: 140, y: 110 }).wire({ x: 140, y: 110 }, [u, PIN_3V3]).wire([pot, 0], [b.add("ground", 140, 280), 0]).wire([pot, 2], [u, gpio(34)]);
      b.wire([u, gpio(18)], [r, 0]).wire([r, 1], [s, 2]).wire([s, 0], [b.add("ground", 580, 220), 0]);
      b.add("label", 630, 200, { rot: 1, params: { net: "5V" } });
      b.wire([s, 1], { x: 630, y: 200 });
      b.add("label", 540, 330, { rot: 2, params: { net: "5V" } });
      b.wire([cap, 0], { x: 540, y: 330 }).wire([cap, 1], [b.add("ground", 540, 430), 0]);
      b.add("label", 270, 360, { rot: 2, params: { net: "5V" } });
      b.wire([u, GND_LEFT], [b.add("ground", 240, 420), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-parking",
    title: "ESP32: parking sensor",
    blurb: "An ultrasonic sensor measures the distance to a wall, and the LED blinks faster the nearer it gets. The program times the sensor's echo with time_pulse_us, and a timer blinks the LED meanwhile. The sensor works at 5 V and the board at 3.3 V, so R1 and R2 bring its signal down. Press Run code, then drag U2's distance slider.",
    build() {
      const b = new CircuitBuilder("ESP32: parking sensor");
      const u = b.add("esp32", 240, 220, { params: { code: PARKING } });
      const s = b.add("sonar", 540, 80, { params: { d: "100" } });
      const r1 = b.add("resistor", 550, 170, { rot: 1, name: "R1", params: { R: "1k" } });
      const r2 = b.add("resistor", 550, 250, { rot: 1, name: "R2", params: { R: "2k" } });
      const r3 = b.add("resistor", 390, 270, { name: "R3", params: { R: "330" } });
      const led = b.add("led", 460, 320, { rot: 1 });
      b.add("label", 510, 120, { rot: 2, params: { net: "5V" } });
      b.add("label", 170, 310, { rot: 2, params: { net: "5V" } });
      b.wire([s, 2], [r1, 0]).wire([r1, 1], [r2, 0]).wire([u, gpio(18)], { x: 550, y: 210 }).wire([r2, 1], [b.add("ground", 550, 310), 0]);
      b.wire([s, 3], [b.add("ground", 610, 150), 0]).wire([u, gpio(5)], [s, 1]);
      b.wire([u, gpio(2)], [r3, 0]).wire([r3, 1], [led, 0]).wire([led, 1], [b.add("ground", 460, 380), 0]);
      b.wire([u, GND_LEFT], [b.add("ground", 130, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-level",
    title: "ESP32: bubble level",
    blurb: "A motion sensor measures which way gravity pulls, and the program works out from that how far it is tilted. The display shows a bubble, as in a spirit level. Tilt U3 with its sliders and bring the bubble back to the middle.",
    build() {
      const b = new CircuitBuilder("ESP32: bubble level");
      const u = b.add("esp32", 240, 220, { params: { code: LEVEL } });
      const oled = b.add("oled", 420, 30);
      const mpu = b.add("mpu6050", 580, 40, { params: { roll: "20", pitch: "-8" } });
      b.wire([u, gpio(22)], [oled, 2]).wire([u, gpio(21)], [oled, 3]);
      b.wire({ x: 430, y: 150 }, [mpu, 2]).wire({ x: 450, y: 180 }, [mpu, 3]);
      for (const [g, v] of [[[oled, 0], [oled, 1]], [[mpu, 1], [mpu, 0]]] as [string, number][][]) {
        const at = b.pin(g);
        b.wire(g, [b.add("ground", at.x, at.y + 20), 0]);
        b.add("label", b.pin(v).x, b.pin(v).y, { rot: 1, params: { net: "3V3" } });
      }
      b.add("label", 170, 130, { rot: 2, params: { net: "3V3" } });
      b.wire([u, GND_LEFT], [b.add("ground", 130, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-power-meter",
    title: "ESP32: power meter",
    blurb: "A current sensor sits in the plus wire of two 12 V lamps. The program reads the voltage and the current from it and works out the power, and the energy used since the start. Close S1 to light the second lamp.",
    build() {
      const b = new CircuitBuilder("ESP32: power meter");
      const u = b.add("esp32", 240, 220, { params: { code: POWER_METER } });
      const oled = b.add("oled", 420, 30);
      const ina = b.add("ina219", 580, 40);
      b.wire([u, gpio(22)], [oled, 2]).wire([u, gpio(21)], [oled, 3]);
      b.wire({ x: 430, y: 150 }, [ina, 2]).wire({ x: 450, y: 180 }, [ina, 3]);
      for (const [g, v] of [[[oled, 0], [oled, 1]], [[ina, 1], [ina, 0]]] as [string, number][][]) {
        const at = b.pin(g);
        b.wire(g, [b.add("ground", at.x, at.y + 20), 0]);
        b.add("label", b.pin(v).x, b.pin(v).y, { rot: 1, params: { net: "3V3" } });
      }
      const v1 = b.add("vdc", 500, 70, { params: { V: "12" } });
      b.wire([v1, 1], [b.add("ground", 500, 120), 0]).wire([v1, 0], [ina, 5]);
      const l1 = b.add("lamp", 680, 90, { rot: 1, name: "LA1" });
      const sw = b.add("switch", 740, 30);
      const l2 = b.add("lamp", 800, 90, { rot: 1, name: "LA2" });
      b.wire([ina, 4], [sw, 0]).wire({ x: 680, y: 30 }, [l1, 0]).wire([sw, 1], [l2, 0]);
      for (const l of [l1, l2]) b.wire([l, 1], [b.add("ground", b.pin([l, 1]).x, 150), 0]);
      b.add("label", 170, 130, { rot: 2, params: { net: "3V3" } });
      b.wire([u, GND_LEFT], [b.add("ground", 130, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-altimeter",
    title: "ESP32: altimeter",
    blurb: "Air gets thinner with height, by about 12 Pa for each metre near the sea. A BME280 measures the pressure, and the program works out how high it is. Drag U3's air pressure down and climb a mountain.",
    build() {
      const b = new CircuitBuilder("ESP32: altimeter");
      const u = b.add("esp32", 240, 220, { params: { code: ALTIMETER } });
      const oled = b.add("oled", 420, 30);
      const bme = b.add("bme280", 580, 40, { params: { temp: "14", hum: "60", press: "955" } });
      b.wire([u, gpio(22)], [oled, 2]).wire([u, gpio(21)], [oled, 3]);
      b.wire({ x: 430, y: 150 }, [bme, 2]).wire({ x: 450, y: 180 }, [bme, 3]);
      for (const [g, v] of [[[oled, 0], [oled, 1]], [[bme, 1], [bme, 0]]] as [string, number][][]) {
        const at = b.pin(g);
        b.wire(g, [b.add("ground", at.x, at.y + 20), 0]);
        b.add("label", b.pin(v).x, b.pin(v).y, { rot: 1, params: { net: "3V3" } });
      }
      b.add("label", 170, 130, { rot: 2, params: { net: "3V3" } });
      b.wire([u, GND_LEFT], [b.add("ground", 130, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-clock",
    title: "ESP32: clock with a battery",
    blurb: "The ESP32 forgets the time when its power goes off. A DS3231 has a battery and goes on counting. The program reads the date and the time from it five times a second and shows them. It starts with your computer's time.",
    build() {
      const b = new CircuitBuilder("ESP32: clock with a battery");
      const u = b.add("esp32", 240, 220, { params: { code: CLOCK } });
      const oled = b.add("oled", 420, 30);
      const rtc = b.add("ds3231", 580, 40);
      b.wire([u, gpio(22)], [oled, 2]).wire([u, gpio(21)], [oled, 3]);
      b.wire({ x: 430, y: 150 }, [rtc, 2]).wire({ x: 450, y: 180 }, [rtc, 3]);
      for (const m of [oled, rtc]) {
        const [g, v] = [b.pin([m, 0]), b.pin([m, 1])];
        b.wire([m, 0], [b.add("ground", g.x, g.y + 20), 0]);
        b.add("label", v.x, v.y, { rot: 1, params: { net: "3V3" } });
      }
      b.add("label", 170, 130, { rot: 2, params: { net: "3V3" } });
      b.wire([u, GND_LEFT], [b.add("ground", 130, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
  {
    id: "esp32-thermometer",
    title: "ESP32: thermometer with a display",
    blurb: "A temperature sensor and an OLED display share two wires, SCL and SDA: an I2C bus. The program asks the sensor for the temperature five times a second and draws it on the display, as a number and as a bar. Select U3 and drag its temperature slider.",
    build() {
      const b = new CircuitBuilder("ESP32: thermometer with a display");
      const u = b.add("esp32", 240, 220, { params: { code: THERMOMETER } });
      const oled = b.add("oled", 420, 30);
      const lm = b.add("lm75", 580, 40, { params: { temp: "23.5" } });
      // GND, VCC, SCL, SDA on both
      b.wire([u, gpio(22)], [oled, 2]).wire([u, gpio(21)], [oled, 3]);
      b.wire({ x: 430, y: 150 }, [lm, 2]).wire({ x: 450, y: 180 }, [lm, 3]);
      for (const m of [oled, lm]) {
        const [g, v] = [b.pin([m, 0]), b.pin([m, 1])];
        b.wire([m, 0], [b.add("ground", g.x, g.y + 20), 0]);
        b.add("label", v.x, v.y, { rot: 1, params: { net: "3V3" } });
      }
      b.add("label", 170, 130, { rot: 2, params: { net: "3V3" } });
      b.wire([u, GND_LEFT], [b.add("ground", 130, 380), 0]);
      return b.analysis({ kind: "op" }).c;
    },
  },
];
