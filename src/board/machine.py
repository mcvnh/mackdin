# MicroPython's machine and time for the simulated ESP32 board, and what runs a program on them.
# Names and behaviour follow MicroPython's ESP32 port, so a program can go to a real board unchanged.
# _hw is pyRuntime.js. _hw.pause() stops Python in the middle of whatever it is doing, until the simulation
# has reached the moment planned. It must take no arguments (see pyRuntime.js).
import builtins, framebuf, io, sys, _hw

_INPUT_ONLY = (34, 35, 36, 39)
_FLASH = (6, 7, 8, 9, 10, 11)
_GPIO = (0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33) + _INPUT_ONLY
_ANALOG = (36, 39, 32, 33, 34, 35, 4, 0, 2, 15, 13, 12, 14, 27, 25, 26)
_LIMIT = "isn't simulated. The simulated ESP32 has Pin, ADC, PWM, I2C, time and print()"


def _pass(us):
    _hw.plan(us)
    _hw.pause()


def _read(gpio, analog):
    _hw.ask(gpio, analog)
    _hw.pause()
    return _hw.answer()


def _number(id):
    if isinstance(id, Pin):
        return id._n
    if isinstance(id, str):
        id = id[4:] if id.startswith("GPIO") else id
        if not id.isdigit():
            raise ValueError("invalid pin: use its GPIO number, like Pin(2)")
        id = int(id)
    if id in _FLASH:
        raise ValueError("GPIO %d is wired to the board's flash memory and can't be used" % id)
    if id not in _GPIO:
        raise ValueError("invalid pin: an ESP32 board has no GPIO %s" % id)
    return id


class Pin:
    IN = 1
    OUT = 3
    OPEN_DRAIN = 7
    PULL_DOWN = 1
    PULL_UP = 2
    DRIVE_0 = 0
    DRIVE_1 = 1
    DRIVE_2 = 2
    DRIVE_3 = 3
    IRQ_RISING = 1
    IRQ_FALLING = 2
    _all = {}

    # one state for each GPIO, however many Pin objects there are for it
    def __init__(self, id, mode=-1, pull=-1, *, value=None, drive=None, hold=None):
        self._n = n = _number(id)
        self._s = Pin._all.setdefault(n, [Pin.IN, 0, 0])
        if mode != -1 or pull != -1 or value is not None:
            self.init(mode, pull, value=value, drive=drive)

    def init(self, mode=-1, pull=-1, *, value=None, drive=None, hold=None):
        s = self._s
        if drive not in (None, Pin.DRIVE_2):
            _hw.note("GPIO %d: the drive strength isn't simulated. A pin always drives through about 30 ohms." % self._n)
        if mode is not None and mode != -1:
            if mode not in (Pin.IN, Pin.OUT, Pin.OPEN_DRAIN):
                raise ValueError("invalid pin mode")
            if mode != Pin.IN and self._n in _INPUT_ONLY:
                raise ValueError("GPIO %d can only be an input" % self._n)
            s[0] = mode
        if pull != -1:
            if pull and self._n in _INPUT_ONLY:
                raise ValueError("GPIO %d has no pull-up or pull-down: add a resistor" % self._n)
            s[1] = pull or 0
        if value is not None:
            s[2] = 1 if value else 0
        self._put()

    def _put(self):
        mode, pull, v = self._s
        # an open drain only pulls down: high lets go
        drive = 2 if mode == Pin.IN or (mode == Pin.OPEN_DRAIN and v) else v
        # at once: an endless loop may come next, and the pin has to change before it
        _hw.pin(self._n, drive, pull)
        _pass(0)

    def value(self, v=None):
        if v is None:
            return int(_read(self._n, False))
        s = self._s
        s[2] = 1 if v else 0
        if s[0] != Pin.IN:
            self._put()

    __call__ = value

    def on(self):
        self.value(1)

    def off(self):
        self.value(0)

    def toggle(self):
        self.value(0 if self._s[2] else 1)

    def irq(self, *a, **k):
        raise NotImplementedError("Pin.irq " + _LIMIT)

    def __repr__(self):
        return "Pin(%d)" % self._n


class ADC:
    ATTN_0DB = 0
    ATTN_2_5DB = 1
    ATTN_6DB = 2
    ATTN_11DB = 3
    WIDTH_9BIT = 9
    WIDTH_10BIT = 10
    WIDTH_11BIT = 11
    WIDTH_12BIT = 12
    # the voltage that reads as the most, for each attenuation
    _full = (1.1, 1.47, 2.2, 3.3)

    def __init__(self, id, *, atten=3):
        self._n = n = _number(id)
        if n not in _ANALOG:
            raise ValueError("GPIO %d has no analog input: use 32 to 39, or 0, 2, 4, 12 to 15, 25 to 27" % n)
        self._bits = 12
        self.atten(atten)
        _hw.pin(n, 2, 0)

    def init(self, *, atten=3):
        self.atten(atten)

    def atten(self, a):
        if a not in (0, 1, 2, 3):
            raise ValueError("invalid atten")
        self._a = a

    def width(self, bits):
        if bits not in (9, 10, 11, 12):
            raise ValueError("invalid width")
        self._bits = bits

    def _volts(self):
        v = max(0.0, _read(self._n, True))
        full = ADC._full[self._a]
        if v > full:
            if self._a < 3:
                _hw.note("GPIO %d is over %g V, the most ADC(%d) can read as it is set. Add .atten(ADC.ATTN_11DB) to read up to 3.3 V." % (self._n, full, self._n))
            v = full
        return v

    def read(self):
        top = (1 << self._bits) - 1
        return min(top, int(self._volts() / ADC._full[self._a] * top + 0.5))

    def read_u16(self):
        return min(65535, int(self._volts() / ADC._full[self._a] * 65535 + 0.5))

    def read_uv(self):
        return int(self._volts() * 1000 + 0.5) * 1000


class PWM:
    # [frequency, share of the time high] for each GPIO
    _all = {}

    def __init__(self, dest, freq=None, duty=None, duty_u16=None, duty_ns=None, **k):
        self._n = n = _number(dest)
        if n in _INPUT_ONLY:
            raise ValueError("GPIO %d can only be an input" % n)
        PWM._all.setdefault(n, [5000, 0.5])
        self.init(freq, duty, duty_u16, duty_ns)

    def init(self, freq=None, duty=None, duty_u16=None, duty_ns=None, **k):
        s = PWM._all.setdefault(self._n, [5000, 0.5])
        if freq is not None:
            if not 1 <= freq <= 40000000:
                raise ValueError("frequency must be from 1Hz to 40MHz")
            if freq > 20000:
                raise ValueError("PWM over 20 kHz takes too long to simulate: use 20000 or less here (a real ESP32 goes to 40 MHz)")
            if freq > 5000:
                _hw.note("PWM at %d Hz can run slower than real time. 1000 Hz is quicker to simulate." % freq)
            s[0] = int(freq)
        if duty is not None:
            if not 0 <= duty <= 1023:
                raise ValueError("duty must be from 0 to 1023")
            s[1] = 1.0 if duty == 1023 else duty / 1024
        if duty_u16 is not None:
            if not 0 <= duty_u16 <= 65535:
                raise ValueError("duty_u16 must be from 0 to 65535")
            s[1] = 1.0 if duty_u16 == 65535 else duty_u16 / 65536
        if duty_ns is not None:
            s[1] = min(1.0, max(0.0, duty_ns * 1e-9 * s[0]))
        _hw.pwm(self._n, s[0], s[1])
        _pass(0)

    def _state(self):
        s = PWM._all.get(self._n)
        if s is None:
            raise RuntimeError("PWM is inactive")
        return s

    def freq(self, v=None):
        if v is None:
            return self._state()[0]
        self.init(freq=v)

    def duty(self, v=None):
        if v is None:
            return min(1023, int(self._state()[1] * 1024 + 0.5))
        self.init(duty=v)

    def duty_u16(self, v=None):
        if v is None:
            return min(65535, int(self._state()[1] * 65536 + 0.5))
        self.init(duty_u16=v)

    def duty_ns(self, v=None):
        if v is None:
            s = self._state()
            return int(s[1] / s[0] * 1e9 + 0.5)
        self.init(duty_ns=v)

    def deinit(self):
        if PWM._all.pop(self._n, None):
            _hw.pin(self._n, 0, 0)

    def __repr__(self):
        s = self._state()
        return "PWM(Pin(%d), freq=%d, duty=%d)" % (self._n, s[0], self.duty())


class I2C:
    # the pins each of the two controllers uses by itself
    _own = {0: (18, 19), 1: (25, 26)}

    def __init__(self, id=-1, *, scl=None, sda=None, freq=400000, timeout=50000):
        own = I2C._own.get(id)
        if own is None and id != -1:
            raise ValueError("I2C(%s) doesn't exist: use 0 or 1" % id)
        if own is None and (scl is None or sda is None):
            raise ValueError("scl and sda must be given")
        self._scl = _number(own[0] if scl is None else scl)
        self._sda = _number(own[1] if sda is None else sda)
        self.init(freq=freq)

    def init(self, *, scl=None, sda=None, freq=400000):
        if scl is not None:
            self._scl = _number(scl)
        if sda is not None:
            self._sda = _number(sda)
        if self._scl == self._sda:
            raise ValueError("scl and sda must be different pins")
        self._freq = max(1000, min(1000000, int(freq)))
        for n in (self._scl, self._sda):
            if n in _INPUT_ONLY:
                raise ValueError("GPIO %d can only be an input: I2C needs a pin that can drive" % n)
            # both let go of the wire, with the chip's own weak pull-ups on
            _hw.pin(n, 2, 2)
        _pass(0)

    # one message: what is written, then what is read. None when nothing answers
    def _send(self, addr, w, n=0, probe=False):
        if not 0 <= addr <= 127:
            raise ValueError("I2C address must be from 0 to 127")
        if len(w) > 4096 or n > 4096:
            raise ValueError("4096 bytes at most in one message")
        bits = 9 * (1 + len(w) + (1 + n if n else 0)) + 3
        _hw.i2c(self._scl, self._sda, addr, bytes(w).hex(), n, bits * 1000000 // self._freq + 10)
        _hw.pause()
        e = _hw.answer()
        if e:
            if probe and e == 19:
                return None
            raise OSError(e, "ENODEV: nothing answers at I2C address 0x%02x" % addr if e == 19 else "ETIMEDOUT: the I2C bus is stuck")
        return bytes.fromhex(_hw.data())

    def scan(self):
        return [a for a in range(8, 120) if self._send(a, b"", probe=True) is not None]

    def readfrom(self, addr, n, stop=True):
        return self._send(addr, b"", n)

    def readfrom_into(self, addr, buf, stop=True):
        buf[:] = self._send(addr, b"", len(buf))

    def writeto(self, addr, buf, stop=True):
        self._send(addr, buf)
        return len(buf) + 1

    def writevto(self, addr, vector, stop=True):
        return self.writeto(addr, b"".join([bytes(v) for v in vector]))

    def _mem(self, m, size):
        if size not in (8, 16, 24, 32):
            raise ValueError("invalid addrsize")
        return m.to_bytes(size // 8, "big")

    def readfrom_mem(self, addr, memaddr, n, *, addrsize=8):
        return self._send(addr, self._mem(memaddr, addrsize), n)

    def readfrom_mem_into(self, addr, memaddr, buf, *, addrsize=8):
        buf[:] = self.readfrom_mem(addr, memaddr, len(buf), addrsize=addrsize)

    def writeto_mem(self, addr, memaddr, buf, *, addrsize=8):
        self._send(addr, self._mem(memaddr, addrsize) + bytes(buf))

    def __repr__(self):
        return "I2C(scl=%d, sda=%d, freq=%d)" % (self._scl, self._sda, self._freq)


# as MicroPython's ssd1306 driver: on a real board, install that with mip.install("ssd1306")
class SSD1306_I2C(framebuf.FrameBuffer):
    def __init__(self, width, height, i2c, addr=0x3C, external_vcc=False):
        if (width, height) != (128, 64):
            raise ValueError("The simulated display has 128 by 64 pixels")
        self.width = width
        self.height = height
        self.i2c = i2c
        self.addr = addr
        self.pages = height // 8
        self.buffer = bytearray(self.pages * width)
        super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
        for c in (0xAE, 0x20, 0, 0x40, 0xA1, 0xA8, 63, 0xC8, 0xD3, 0, 0xDA, 0x12, 0xD5, 0x80, 0xD9, 0xF1, 0xDB, 0x30, 0x81, 0xFF, 0xA4, 0xA6, 0x8D, 0x14, 0xAF):
            self.write_cmd(c)
        self.fill(0)
        self.show()

    def write_cmd(self, cmd):
        self.i2c.writeto(self.addr, bytes((0x80, cmd)))

    def write_data(self, buf):
        self.i2c.writevto(self.addr, (b"\x40", buf))

    def poweroff(self):
        self.write_cmd(0xAE)

    def poweron(self):
        self.write_cmd(0xAF)

    def contrast(self, contrast):
        self.write_cmd(0x81)
        self.write_cmd(contrast)

    def invert(self, invert):
        self.write_cmd(0xA6 | (invert & 1))

    def rotate(self, rotate):
        self.write_cmd(0xC0 | ((rotate & 1) << 3))
        self.write_cmd(0xA0 | (rotate & 1))

    def show(self):
        for c in (0x21, 0, self.width - 1, 0x22, 0, self.pages - 1):
            self.write_cmd(c)
        self.write_data(self.buffer)


class _Module:
    def __init__(self, name, **k):
        self.__name__ = name
        for n in k:
            setattr(self, n, k[n])


def _sleep(us):
    if us >= 0:
        _pass(us)


def _ticks(div):
    _pass(2)
    return _hw.ticks(div)


def _ticks_add(a, b):
    return (a + b) & 0x3FFFFFFF


def _ticks_diff(a, b):
    return ((a - b + 0x20000000) & 0x3FFFFFFF) - 0x20000000


def _seconds():
    _pass(2)
    return _hw.seconds()


def _sleep_s(s):
    if s < 0:
        raise ValueError("sleep length must be non-negative")
    _pass(s * 1000000)


machine = _Module("machine", Pin=Pin, ADC=ADC, PWM=PWM, I2C=I2C, SoftI2C=I2C, freq=lambda *a: 160000000)
time = _Module(
    "time",
    sleep=_sleep_s,
    sleep_ms=lambda ms: _sleep(int(ms) * 1000),
    sleep_us=lambda us: _sleep(int(us)),
    ticks_ms=lambda: _ticks(1000),
    ticks_us=lambda: _ticks(1),
    ticks_cpu=lambda: _ticks(1),
    ticks_add=_ticks_add,
    ticks_diff=_ticks_diff,
    time=lambda: int(_seconds()),
    time_ns=lambda: int(_seconds() * 1000000) * 1000,
)
for _n in ("machine", "umachine"):
    sys.modules[_n] = machine
for _n in ("time", "utime"):
    sys.modules[_n] = time
sys.modules["ssd1306"] = _Module("ssd1306", SSD1306_I2C=SSD1306_I2C)


def _print(*a, sep=" ", end="\n", file=None):
    s = (" " if sep is None else sep).join([str(x) for x in a]) + ("\n" if end is None else end)
    if file is not None and file is not sys.stdout:
        file.write(s)
        return
    # a board sends it over USB at 115200 baud, and waits when it can't keep up
    _hw.text(s)
    _pass(0)


def _input(*a):
    raise NotImplementedError("input() " + _LIMIT)


_MISSING = ("network", "bluetooth", "ubluetooth", "aioble", "socket", "usocket", "requests", "urequests", "mqtt", "umqtt", "ssl", "esp", "esp32", "espnow", "neopixel", "dht", "onewire", "ds18x20", "asyncio", "uasyncio", "_thread")
_PARTS = ("SPI", "SoftSPI", "UART", "Timer", "RTC", "WDT", "DAC", "I2S", "TouchPad", "SDCard", "Signal", "time_pulse_us", "deepsleep", "lightsleep", "reset", "disable_irq", "enable_irq", "unique_id")


def _hint(e):
    s = str(e)
    if isinstance(e, (ImportError, AttributeError)):
        for n in _PARTS:
            if "'%s'" % n in s or s.endswith(" " + n):
                return "machine.%s %s." % (n, _LIMIT)
        for n in _MISSING:
            if "'%s'" % n in s or s.endswith(" " + n):
                return "The module %s %s." % (n, _LIMIT)
    return None


# returns the text of the error that ended the program, or None
def _go():
    g = {"__name__": "__main__", "print": _print, "input": _input}
    try:
        exec(compile(_hw.code(), "main.py", "exec"), g)
    except SystemExit:
        pass
    except BaseException as e:
        b = io.StringIO()
        sys.print_exception(e, b)
        # the lines about this file are of no use to the reader
        s = "\n".join([l for l in b.getvalue().split("\n") if "machine_py" not in l and "<stdin>" not in l and "<string>" not in l])
        h = _hint(e)
        _hw.failed(s.strip() + ("\n" + h if h else ""))
