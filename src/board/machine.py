# MicroPython's machine and time for the simulated ESP32 board, and what runs a program on them.
# Names and behaviour follow MicroPython's ESP32 port, so a program can go to a real board unchanged.
# _hw is pyRuntime.js. _hw.pause() stops Python in the middle of whatever it is doing, until the simulation
# has reached the moment planned. It must take no arguments (see pyRuntime.js).
import builtins, framebuf, io, sys, _hw

_INPUT_ONLY = (34, 35, 36, 39)
_FLASH = (6, 7, 8, 9, 10, 11)
_GPIO = (0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33) + _INPUT_ONLY
_ANALOG = (36, 39, 32, 33, 34, 35, 4, 0, 2, 15, 13, 12, 14, 27, 25, 26)
_LIMIT = "isn't simulated. The simulated ESP32 has Pin, ADC, DAC, PWM, I2C, SPI, Timer, time and print()"


# interrupts: GPIO -> [handler, edges that call it, its Pin], and timers that run
_irqs = {}
_timers = []
# a pin time_pulse_us measures, and each watched pin's last change: GPIO -> (level, time)
_pulsed = []
_edge = {}
_queue = []
# whether a handler runs now, and whether they may
_now = [False, True]
# writes in a row that changed nothing
_idle = [0]
# set when a handler has something for a waiting asyncio task
_woken = [False]


# rest: only for as long as something can still happen
# loop: the asyncio loop waits, and a handler can end that
def _pass(us, rest=False, loop=False):
    if not _irqs and not _timers:
        _hw.plan(us)
        _hw.pause()
        return
    end = _hw.now() + us
    while True:
        wait = max(0, end - _hw.now())
        if _now[1] and not _now[0]:
            for t in _timers:
                wait = min(wait, max(0, t._due - _hw.now()))
        _hw.plan(wait)
        _hw.pause()
        _collect()
        _handle()
        if end - _hw.now() < 1 or (loop and _woken[0]) or (rest and not _irqs and not _timers):
            return


def _read(gpio, analog):
    _hw.ask(gpio, analog)
    _hw.pause()
    a = _hw.answer()
    if _irqs or _timers:
        _collect()
        _handle()
    return a


# what the watched pins did during the last wait
def _collect():
    for e in _hw.edges().split(";")[:-1]:
        n, level, at = [int(x) for x in e.split(",")]
        _edge[n] = (level, at)
        if n in _irqs and _irqs[n][1] & (1 if level else 2):
            # one call waits at most, as a board has one flag for each pin
            if n not in _queue:
                _queue.append(n)


# Call the handlers whose moment has come. As on a board (soft interrupts), they run between two steps of the
# program, and one never interrupts another.
def _handle():
    if _now[0] or not _now[1]:
        return
    _now[0] = True
    try:
        for n in [_queue.pop(0) for _ in range(len(_queue))]:
            if n in _irqs:
                _irqs[n][0](_irqs[n][2])
        for t in list(_timers):
            if t in _timers and t._due - _hw.now() < 1:
                if t._mode == Timer.ONE_SHOT:
                    _timers.remove(t)
                else:
                    # a tick missed while the program was busy is lost
                    t._due = max(t._due + t._period, _hw.now())
                if t._call:
                    t._call(t)
    finally:
        _now[0] = False


def _watch():
    _hw.watch(",".join([str(n) for n in set(list(_irqs) + _pulsed)]))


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
        # A loop that only repeats what is there still lets time pass now and then
        if _hw.pin(self._n, drive, pull) or _idle[0] >= 50:
            _idle[0] = 0
            _pass(0)
        else:
            _idle[0] += 1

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

    def irq(self, handler=None, trigger=3, *, priority=1, wake=None, hard=False):
        if not 1 <= trigger <= 3:
            raise ValueError("trigger must be Pin.IRQ_RISING, Pin.IRQ_FALLING or both: interrupts on a level aren't simulated")
        if handler is None:
            _irqs.pop(self._n, None)
        else:
            if not callable(handler):
                raise ValueError("handler must be a function: write irq(handler=pressed), without brackets after its name")
            _irqs[self._n] = [handler, trigger, self]
        _watch()
        # from now on, not from the next wait
        _pass(0)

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


class Timer:
    ONE_SHOT = 0
    PERIODIC = 1

    def __init__(self, id=-1, **k):
        if not -1 <= id <= 3:
            raise ValueError("invalid Timer number: use 0 to 3")
        self._id = id
        self._mode = 1
        self._period = 0
        self._due = 0
        self._call = None
        # a real timer of this number is one and the same
        for t in list(_timers):
            if id >= 0 and t._id == id:
                _timers.remove(t)
        if k:
            self.init(**k)

    def init(self, *, mode=1, freq=-1, period=-1, callback=None, tick_hz=1000, hard=False):
        us = 1000000 / freq if freq > 0 else period * 1000000 / tick_hz
        if us <= 0:
            raise ValueError("give a Timer its period in ms, or its freq in Hz")
        if us < 100:
            raise ValueError("A Timer over 10 kHz takes too long to simulate")
        if callback is not None and not callable(callback):
            raise ValueError("callback must be a function: write callback=tick, without brackets after its name")
        self.deinit()
        self._mode = mode
        self._period = us
        self._call = callback
        self._due = _hw.now() + us
        _timers.append(self)

    def deinit(self):
        if self in _timers:
            _timers.remove(self)

    def value(self):
        return max(0, int((self._period - self._due + _hw.now()) / 1000)) if self in _timers else 0

    def __repr__(self):
        return "Timer(%d)" % self._id


class Signal:
    def __init__(self, pin, *a, invert=False):
        self._p = pin if isinstance(pin, Pin) else Pin(pin, *a)
        self._i = 1 if invert else 0

    def value(self, v=None):
        if v is None:
            return self._p.value() ^ self._i
        self._p.value((1 if v else 0) ^ self._i)

    __call__ = value

    def on(self):
        self.value(1)

    def off(self):
        self.value(0)


# handlers don't run meanwhile, as on a board
def _until(n, level, want, us):
    if level == want:
        return _hw.now()
    end = _hw.now() + us
    _edge.pop(n, None)
    while True:
        left = end - _hw.now()
        if left < 1:
            return None
        _hw.plan(left)
        _hw.pause()
        _collect()
        if n in _edge and _edge[n][0] == want:
            return _edge[n][1]


def _time_pulse_us(pin, pulse_level, timeout_us=1000000):
    n = pin._n
    level = 1 if pulse_level else 0
    now = int(_read(n, False))
    _pulsed.append(n)
    _watch()
    try:
        start = _until(n, now, level, timeout_us)
        if start is None:
            return -2
        end = _until(n, level, 1 - level, timeout_us)
        return -1 if end is None else end - start
    finally:
        _pulsed.remove(n)
        _watch()


def _disable_irq():
    was = _now[1]
    _now[1] = False
    return was


def _enable_irq(state=True):
    _now[1] = bool(state)
    _pass(0)


class DAC:
    def __init__(self, id, *, bits=8):
        self._n = n = _number(id)
        if n not in (25, 26):
            raise ValueError("GPIO %d has no analog output: use 25 or 26, or PWM" % n)
        self.write(0)

    def write(self, value):
        if not 0 <= value <= 255:
            raise ValueError("value must be from 0 to 255")
        _hw.dac(self._n, value / 255)
        _pass(0)

    def __repr__(self):
        return "DAC(Pin(%d))" % self._n


# SPI by real edges on the pins, so whatever is wired to them hears it
class SoftSPI:
    MSB = 0
    LSB = 1

    def __init__(self, baudrate=500000, *, polarity=0, phase=0, bits=8, firstbit=0, sck=None, mosi=None, miso=None):
        if sck is None or mosi is None or miso is None:
            raise ValueError("must specify all of sck/mosi/miso")
        self._set(baudrate, polarity, phase, bits, firstbit, sck, mosi, miso)

    def _set(self, baudrate, polarity, phase, bits, firstbit, sck, mosi, miso):
        if bits != 8:
            raise ValueError("bits must be 8")
        if firstbit not in (0, 1):
            raise ValueError("firstbit must be SPI.MSB or SPI.LSB")
        if baudrate <= 0:
            raise ValueError("baudrate must be over 0")
        self._sck, self._mosi, self._miso = [None if p is None else _number(p) for p in (sck, mosi, miso)]
        for n in (self._sck, self._mosi):
            if n in _INPUT_ONLY:
                raise ValueError("GPIO %d can only be an input: SPI drives sck and mosi" % n)
        # a pin change takes 1 us here
        if baudrate > 250000:
            _hw.note("SPI runs at 250 kHz at most here. The bytes are the same as on a real board, only slower.")
        self._half = max(2, int(500000 / baudrate + 0.5))
        self._pol = 1 if polarity else 0
        self._pha = 1 if phase else 0
        self._lsb = firstbit
        _hw.pin(self._sck, self._pol, 0)
        if self._mosi is not None:
            _hw.pin(self._mosi, 0, 0)
        if self._miso is not None:
            _hw.pin(self._miso, 2, 0)
        _pass(0)

    def init(self, baudrate=None, *, polarity=None, phase=None, bits=8, firstbit=None, sck=None, mosi=None, miso=None):
        old = lambda new, was: was if new is None else new
        self._set(500000 / self._half if baudrate is None else baudrate, old(polarity, self._pol), old(phase, self._pha), bits, old(firstbit, self._lsb), old(sck, self._sck), old(mosi, self._mosi), old(miso, self._miso))

    def deinit(self):
        for n in (self._sck, self._mosi):
            if n is not None:
                _hw.pin(n, 2, 0)
        _pass(0)

    def _byte(self, v, read):
        got = 0
        lead, h = 1 - self._pol, self._half
        for k in range(8):
            k = k if self._lsb else 7 - k
            if self._pha:
                _hw.pin(self._sck, lead, 0)
            if self._mosi is not None:
                _hw.pin(self._mosi, v >> k & 1, 0)
            _hw.skip(h - 1 - self._pha if self._mosi is not None else h - self._pha)
            # both sides read at this edge
            if read and self._miso is not None:
                got |= int(_read(self._miso, False)) << k
            _hw.pin(self._sck, self._pol if self._pha else lead, 0)
            _hw.skip(h - 1)
            if not self._pha:
                _hw.pin(self._sck, self._pol, 0)
        _pass(0)
        return got

    def write(self, buf):
        # only what has bytes, as on a board: bytes(5) would be five zeros
        for v in buf.encode() if isinstance(buf, str) else bytes(memoryview(buf)):
            self._byte(v, False)

    def read(self, nbytes, write=0):
        return bytes([self._byte(write, True) for _ in range(nbytes)])

    def readinto(self, buf, write=0):
        for i in range(len(buf)):
            buf[i] = self._byte(write, True)

    def write_readinto(self, write_buf, read_buf):
        if len(write_buf) != len(read_buf):
            raise ValueError("buffers must be the same length")
        for i, v in enumerate(bytes(write_buf)):
            read_buf[i] = self._byte(v, True)


class SPI(SoftSPI):
    # sck, mosi and miso each of the two controllers uses by itself
    _own = {1: (14, 13, 12), 2: (18, 23, 19)}

    def __init__(self, id, baudrate=1000000, *, polarity=0, phase=0, bits=8, firstbit=0, sck=None, mosi=None, miso=None):
        own = SPI._own.get(id)
        if own is None:
            raise ValueError("SPI(%s) doesn't exist: use 1 or 2" % id)
        self._set(baudrate, polarity, phase, bits, firstbit, own[0] if sck is None else sck, own[1] if mosi is None else mosi, own[2] if miso is None else miso)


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


# with the names of the i2c_lcd driver most programs use (I2cLcd); on a real board, copy that to it
class I2cLcd:
    def __init__(self, i2c, i2c_addr, num_lines, num_columns):
        if (num_lines, num_columns) != (2, 16):
            raise ValueError("The simulated display has 2 lines of 16 characters: I2cLcd(i2c, 0x27, 2, 16)")
        self.i2c = i2c
        self.i2c_addr = i2c_addr
        self.num_lines = num_lines
        self.num_columns = num_columns
        self.cursor_x = 0
        self.cursor_y = 0
        self.implied_newline = False
        self.backlight = 8
        i2c.writeto(i2c_addr, b"\0")
        _pass(20000)
        # from eight wires, or whatever it was left at, to four
        for c in (3, 3, 3, 2):
            self._send(bytes((c << 4 | 4, c << 4)))
            _pass(5000)
        self._show = 4
        self.hal_write_command(0x28)
        self.display_off()
        self.clear()
        self.hal_write_command(0x06)
        self.hide_cursor()
        self.display_on()

    def _send(self, b):
        self.i2c.writeto(self.i2c_addr, bytes([v | self.backlight for v in b]))

    def _byte(self, v, rs):
        h, l = v & 0xF0 | rs, (v & 15) << 4 | rs
        self._send((h | 4, h, l | 4, l))

    def hal_write_command(self, cmd):
        self._byte(cmd, 0)
        if cmd <= 3:
            _pass(5000)

    def hal_write_data(self, data):
        self._byte(data, 1)

    def _switch(self, on, off=0):
        self._show = self._show & ~off | on
        self.hal_write_command(8 | self._show)

    def display_on(self):
        self._switch(4)

    def display_off(self):
        self._switch(0, 4)

    def show_cursor(self):
        self._switch(2, 1)

    def hide_cursor(self):
        self._switch(0, 3)

    def blink_cursor_on(self):
        self._switch(3)

    def blink_cursor_off(self):
        self._switch(2, 1)

    def backlight_on(self):
        self.backlight = 8
        self._send(b"\0")

    def backlight_off(self):
        self.backlight = 0
        self._send(b"\0")

    def clear(self):
        self.hal_write_command(1)
        self.hal_write_command(2)
        self.cursor_x = 0
        self.cursor_y = 0

    def move_to(self, cursor_x, cursor_y):
        self.cursor_x = cursor_x
        self.cursor_y = cursor_y
        self.hal_write_command(0x80 | cursor_x & 0x3F | (0x40 if cursor_y & 1 else 0))

    def putchar(self, char):
        if char == "\n":
            # one that comes right at a line's end has happened already
            if not self.implied_newline:
                self.cursor_x = self.num_columns
        else:
            self.hal_write_data(ord(char) & 255)
            self.cursor_x += 1
        self.implied_newline = self.cursor_x >= self.num_columns and char != "\n"
        if self.cursor_x >= self.num_columns:
            self.cursor_x = 0
            self.cursor_y = (self.cursor_y + 1) % self.num_lines
        self.move_to(self.cursor_x, self.cursor_y)

    def putstr(self, string):
        for char in string:
            self.putchar(char)

    def custom_char(self, location, charmap):
        self.hal_write_command(0x40 | (location & 7) << 3)
        for i in range(8):
            self.hal_write_data(charmap[i])
        self.move_to(self.cursor_x, self.cursor_y)


# A strip's bits are too short to simulate one by one: the pin stays high for as long as they take
def _bitstream(pin, encoding, timing, buf):
    if encoding != 0:
        raise ValueError("encoding must be 0")
    n = pin._n
    if n in _INPUT_ONLY:
        raise ValueError("GPIO %d can only be an input: a strip needs a pin that can drive" % n)
    pull = pin._s[1]
    _hw.pin(n, 0, pull)
    _hw.pixels(n, "", 2)
    _hw.pause()
    if len(buf):
        _hw.pin(n, 1, pull)
        _hw.pixels(n, bytes(buf).hex(), len(buf) * 4 * sum(timing) // 1000)
        _hw.pause()
    pin._s[0] = Pin.OUT
    pin._s[2] = 0
    pin._put()


# as MicroPython's neopixel module
class NeoPixel:
    ORDER = (1, 0, 2, 3)

    def __init__(self, pin, n, bpp=3, timing=1):
        if not isinstance(pin, Pin):
            raise TypeError("give NeoPixel a Pin, like NeoPixel(Pin(4), 8)")
        if not 1 <= n * bpp <= 4096:
            raise ValueError("4096 bytes at most: 1365 LEDs")
        self.pin = pin
        self.n = n
        self.bpp = bpp
        self.buf = bytearray(n * bpp)
        self.timing = ((400, 850, 800, 450) if timing else (800, 1700, 1600, 900)) if isinstance(timing, int) else timing
        if bpp != 3:
            _hw.note("The simulated strip has red, green and blue only: with bpp=%d its colours come out wrong, as on a real one." % bpp)
        pin.init(Pin.OUT)

    def __len__(self):
        return self.n

    def __setitem__(self, i, v):
        if not -self.n <= i < self.n:
            raise IndexError("LED %d doesn't exist: this strip has 0 to %d" % (i, self.n - 1))
        i = i % self.n * self.bpp
        for k in range(self.bpp):
            self.buf[i + self.ORDER[k]] = v[k]

    def __getitem__(self, i):
        if not -self.n <= i < self.n:
            raise IndexError("LED %d doesn't exist: this strip has 0 to %d" % (i, self.n - 1))
        i = i % self.n * self.bpp
        return tuple([self.buf[i + self.ORDER[k]] for k in range(self.bpp)])

    def fill(self, v):
        for i in range(self.n):
            self[i] = v

    def write(self):
        _bitstream(self.pin, 0, self.timing, self.buf)


# as MicroPython's dht module. The sensor's 40 bits come as one message
class DHTBase:
    def __init__(self, pin):
        if not isinstance(pin, Pin):
            raise TypeError("give the sensor a Pin, like DHT22(Pin(4))")
        if pin._n in _INPUT_ONLY:
            raise ValueError("GPIO %d can only be an input: this sensor needs a pin that can drive" % pin._n)
        self.pin = pin
        self.buf = bytearray(5)

    def measure(self):
        n = self.pin._n
        self.pin.init(Pin.OPEN_DRAIN, Pin.PULL_UP, value=0)
        _hw.dht(n, True, 18000)
        _hw.pause()
        self.pin.value(1)
        # what 40 bits take, half of them ones
        _hw.dht(n, False, 4200)
        _hw.pause()
        if _hw.answer():
            raise OSError(_hw.answer(), "ETIMEDOUT: no DHT sensor answers on GPIO %d" % n)
        self.buf[:] = bytes.fromhex(_hw.data())


class DHT11(DHTBase):
    def humidity(self):
        return self.buf[0]

    def temperature(self):
        return self.buf[2]


class DHT22(DHTBase):
    def humidity(self):
        return (self.buf[0] << 8 | self.buf[1]) * 0.1

    def temperature(self):
        t = ((self.buf[2] & 0x7F) << 8 | self.buf[3]) * 0.1
        return -t if self.buf[2] & 0x80 else t


class OneWireError(Exception):
    pass


# as MicroPython's onewire module, a byte at a time
class OneWire:
    SEARCH_ROM = 0xF0
    MATCH_ROM = 0x55
    SKIP_ROM = 0xCC

    def __init__(self, pin):
        if not isinstance(pin, Pin):
            raise TypeError("give the wire a Pin, like OneWire(Pin(4))")
        if pin._n in _INPUT_ONLY:
            raise ValueError("GPIO %d can only be an input: this wire needs a pin that can drive" % pin._n)
        self.pin = pin
        pin.init(Pin.OPEN_DRAIN, Pin.PULL_UP, value=1)

    # a bit takes about 65 us
    def _do(self, op, data="", bits=0):
        _hw.wire(self.pin._n, op, data, bits, max(10, 65 * (bits or 4 * len(data))))
        _hw.pause()

    def reset(self, required=False):
        self.pin.init(Pin.OPEN_DRAIN, Pin.PULL_UP, value=0)
        _hw.wire(self.pin._n, "low", "", 0, 480)
        _hw.pause()
        self.pin.value(1)
        _hw.wire(self.pin._n, "reset", "", 0, 480)
        _hw.pause()
        there = bool(_hw.answer())
        if required and not there:
            raise OneWireError("no 1-Wire sensor answers on GPIO %d" % self.pin._n)
        return there

    def readbit(self):
        self._do("read", "", 1)
        return int(_hw.data(), 16)

    def readbyte(self):
        self._do("read", "", 8)
        return int(_hw.data(), 16)

    def readinto(self, buf):
        if len(buf):
            self._do("read", "", 8 * len(buf))
            buf[:] = bytes.fromhex(_hw.data())

    def writebit(self, value):
        raise NotImplementedError("writebit() " + "isn't simulated: write whole bytes, with writebyte()")

    def writebyte(self, value):
        self._do("write", "%02x" % (value & 255))

    def write(self, buf):
        if len(buf):
            self._do("write", bytes(memoryview(buf)).hex())

    def select_rom(self, rom):
        self.reset()
        self.writebyte(self.MATCH_ROM)
        self.write(rom)

    def scan(self):
        if not self.reset():
            return []
        self._do("scan")
        got = bytes.fromhex(_hw.data())
        roms = [bytearray(got[k : k + 8]) for k in range(0, len(got), 8)]
        # the search takes about 13 ms for each
        _pass(13000 * len(roms))
        return roms

    def crc8(self, data):
        crc = 0
        for v in data:
            crc ^= v
            for _ in range(8):
                crc = (crc >> 1) ^ 0x8C if crc & 1 else crc >> 1
        return crc


class DS18X20:
    def __init__(self, onewire):
        self.ow = onewire
        self.buf = bytearray(9)

    def scan(self):
        return [rom for rom in self.ow.scan() if rom[0] in (0x10, 0x22, 0x28)]

    def convert_temp(self):
        self.ow.reset(True)
        self.ow.writebyte(self.ow.SKIP_ROM)
        self.ow.writebyte(0x44)

    def read_scratch(self, rom):
        self.ow.reset(True)
        self.ow.select_rom(rom)
        self.ow.writebyte(0xBE)
        self.ow.readinto(self.buf)
        if self.ow.crc8(self.buf):
            raise Exception("CRC error")
        return self.buf

    def write_scratch(self, rom, buf):
        self.ow.reset(True)
        self.ow.select_rom(rom)
        self.ow.writebyte(0x4E)
        self.ow.write(buf)

    def read_temp(self, rom):
        buf = self.read_scratch(rom)
        t = buf[1] << 8 | buf[0]
        return (t - 65536 if t & 0x8000 else t) / 16


# asyncio, as MicroPython's: tasks take turns at each await, and the time in between passes in the simulation
class CancelledError(BaseException):
    pass


class TimeoutError(Exception):
    pass


_tasks = []
_cur = [None]


# the task that runs now waits in a list, until something wakes it
def _block(line):
    me = _cur[0]
    me._due = None
    me._line = line
    line.append(me)


def _wake(t):
    t._leave()
    t._due = _hw.now()


class Task:
    def __init__(self, coro):
        self.coro = coro
        # when it goes on (us), or None while it waits for something else
        self._due = _hw.now()
        self._throw = None
        self._over = False
        self._error = None
        self._result = None
        # the tasks that await this one, and functions to call at its end
        self._waiting = []
        self._watch = []
        # the list it waits in, and the task it awaits
        self._line = None
        self._inner = None
        _tasks.append(self)

    def done(self):
        return self._over

    def _leave(self):
        if self._line is not None and self in self._line:
            self._line.remove(self)
        self._line = None

    def cancel(self):
        if self._over:
            return False
        if self is _cur[0]:
            raise RuntimeError("can't cancel self")
        # one that awaits another passes it on
        t = self
        while t._inner and not t._inner._over:
            t = t._inner
        t._throw = CancelledError()
        _wake(t)
        return True

    def _end(self):
        self._over = True
        _tasks.remove(self)
        while self._waiting:
            _wake(self._waiting[0])
        for f in list(self._watch):
            f(self)

    def _step(self):
        _cur[0] = self
        self._leave()
        self._inner = None
        self._due = _hw.now()
        try:
            e = self._throw
            if e:
                self._throw = None
                self.coro.throw(e)
            else:
                self.coro.send(None)
            # cancelled by a task that it cancelled itself
            if self._throw:
                _wake(self)
        except StopIteration as e:
            self._result = e.value
            self._end()
        except (CancelledError, Exception) as e:
            self._error = e
            alone = not self._waiting and not self._watch
            self._end()
            if alone and self is not _main[0] and not isinstance(e, CancelledError):
                _print("Task exception wasn't retrieved")
                b = io.StringIO()
                sys.print_exception(e, b)
                _print(_clean(b.getvalue()))
        finally:
            _cur[0] = None

    # "await task"
    def __iter__(self):
        while not self._over:
            _cur[0]._inner = self
            _block(self._waiting)
            yield
        if self._error:
            raise self._error
        return self._result


_main = [None]


def _task(aw):
    if isinstance(aw, Task):
        return aw
    if not hasattr(aw, "send"):
        raise TypeError("coroutine expected: call the async function, like main()")
    return Task(aw)


def _run(coro):
    if _main[0]:
        raise RuntimeError("asyncio.run() can't be called from a running program: use await")
    main = _main[0] = _task(coro)
    try:
        while not main._over:
            _woken[0] = False
            next = None
            for t in _tasks:
                if t._due is not None and (next is None or t._due < next._due):
                    next = t
            # with nothing left to do it waits for an interrupt, for ever if there is none
            _pass(max(0, next._due - _hw.now()) if next else 60000000, False, True)
            if next and next._due is not None and next._due - _hw.now() < 1:
                # those that go on at the same moment take turns
                if next in _tasks:
                    _tasks.remove(next)
                    _tasks.append(next)
                next._step()
    finally:
        _main[0] = None
        _tasks.clear()
    if main._error:
        raise main._error
    return main._result


def _asleep_us(us):
    _cur[0]._due = _hw.now() + max(0, us)
    yield


def _unwatch(ts, f):
    for t in ts:
        if f in t._watch:
            t._watch.remove(f)


def _wait_for(aw, us):
    t = _task(aw)
    if us is None:
        return (yield from t)
    me = _cur[0]
    end = _hw.now() + us
    line = []

    def over(_):
        if me in line:
            _wake(me)

    t._watch.append(over)
    try:
        while not t._over and end - _hw.now() >= 1:
            _block(line)
            me._due = end
            yield
    except CancelledError:
        t.cancel()
        raise
    finally:
        _unwatch([t], over)
    if t._over:
        return (yield from t)
    # let it clean up first
    t.cancel()
    try:
        yield from t
    except (CancelledError, Exception):
        pass
    raise TimeoutError


def _gather(*aws, return_exceptions=False):
    ts = [_task(a) for a in aws]
    me = _cur[0]
    line = []

    # the first error ends the wait, and the other tasks go on
    def ready():
        return all([t._over for t in ts]) or (not return_exceptions and any([t._error for t in ts]))

    def over(_):
        if me in line and ready():
            _wake(me)

    for t in ts:
        t._watch.append(over)
    try:
        while not ready():
            _block(line)
            yield
    except CancelledError:
        for t in ts:
            t.cancel()
        raise
    finally:
        _unwatch(ts, over)
    if not return_exceptions:
        for t in ts:
            if t._error:
                raise t._error
    return [t._error or t._result for t in ts]


class Event:
    def __init__(self):
        self._on = False
        self._waiting = []

    def is_set(self):
        return self._on

    def set(self):
        self._on = True
        while self._waiting:
            _wake(self._waiting[0])
        _woken[0] = True

    def clear(self):
        self._on = False

    # set() lets go everyone who waits, even when clear() follows at once
    def wait(self):
        if not self._on:
            _block(self._waiting)
            yield
        return True


# for an interrupt's handler: the one that waits takes the flag down again
class ThreadSafeFlag(Event):
    def wait(self):
        while not self._on:
            _block(self._waiting)
            yield
        self._on = False


class Lock:
    def __init__(self):
        # False, True, or the task it is handed to, which goes on next
        self._taken = False
        self._waiting = []

    def locked(self):
        return bool(self._taken)

    def acquire(self):
        if self._taken:
            me = _cur[0]
            _block(self._waiting)
            try:
                yield
            except CancelledError:
                if self._taken is me:
                    self._taken = True
                    self.release()
                raise
        self._taken = True
        return True

    def release(self):
        if self._taken is not True:
            raise RuntimeError("Lock not acquired")
        self._taken = self._waiting[0] if self._waiting else False
        if self._taken:
            _wake(self._taken)

    async def __aenter__(self):
        await self.acquire()
        return self

    async def __aexit__(self, *a):
        self.release()


class _Loop:
    def create_task(self, coro):
        return _task(coro)

    def run_until_complete(self, coro):
        return _run(coro)

    def run_forever(self):
        async def ever():
            await Event().wait()

        _run(ever())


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


# what machine.RTC has added to the time since the start
_clock = [0]


def _seconds():
    _pass(2)
    return _clock[0] + _hw.seconds()


# days since 2000-01-01, where a board's clock starts
def _days(y, m, d):
    y += (m - 1) // 12
    m = (m - 1) % 12 + 1
    if m < 3:
        y -= 1
        m += 12
    return 365 * y + y // 4 - y // 100 + y // 400 + (153 * m - 457) // 5 + d - 730426


def _floor(s):
    n = int(s)
    return n - 1 if n > s else n


def _mktime(t):
    if len(t) not in (8, 9):
        raise TypeError("mktime needs a tuple of length 8 or 9 (%d given)" % len(t))
    y, mo, d, h, mi, s = [int(v) for v in t[:6]]
    return _days(y, mo, d) * 86400 + h * 3600 + mi * 60 + s


# (year, month, day, hour, minute, second, weekday from Monday, day of the year)
def _gmtime(s=None):
    s = _floor(_seconds() if s is None else s)
    n = s // 86400
    s %= 86400
    y = 2000 + n // 366 - (n < 0)
    while _days(y, 1, 1) > n:
        y -= 1
    while _days(y + 1, 1, 1) <= n:
        y += 1
    m = 12
    while _days(y, m, 1) > n:
        m -= 1
    return (y, m, n - _days(y, m, 1) + 1, s // 3600, s // 60 % 60, s % 60, (n + 5) % 7, n - _days(y, 1, 1) + 1)


class RTC:
    def __init__(self, id=0):
        pass

    # (year, month, day, weekday, hours, minutes, seconds, microseconds)
    def datetime(self, t=None):
        if t is None:
            s = _seconds()
            g = _gmtime(s)
            return (g[0], g[1], g[2], g[6], g[3], g[4], g[5], int((s - _floor(s)) * 1000000))
        if len(t) != 8:
            raise TypeError("datetime() needs 8 values: (year, month, day, weekday, hours, minutes, seconds, microseconds)")
        _clock[0] = _mktime((t[0], t[1], t[2], t[4], t[5], t[6], 0, 0)) + t[7] / 1000000 - _hw.seconds()

    def init(self, t):
        self.datetime(t)


def _sleep_s(s):
    if s < 0:
        raise ValueError("sleep length must be non-negative")
    _pass(s * 1000000)


# feed it in time, or a real board starts again
class WDT:
    def __init__(self, id=0, timeout=5000):
        if timeout < 1:
            raise ValueError("WDT timeout too short")
        self._ms = timeout
        self._timer = Timer(-1)
        self.feed()

    def feed(self):
        self._timer.init(mode=Timer.ONE_SHOT, period=self._ms, callback=self._bite)

    def _bite(self, t):
        raise RuntimeError("the watchdog (WDT) wasn't fed for %d ms: a real board restarts now" % self._ms)


def _lightsleep(ms=None):
    if ms is None:
        raise ValueError("lightsleep() needs a time in ms here: nothing else wakes the simulated board")
    _pass(ms * 1000)


# sys as it is on the board
class _Stdin:
    def readline(self, n=-1):
        return _input() + "\n"


class _Sys:
    platform = "esp32"
    stdin = _Stdin()

    def __getattr__(self, n):
        return getattr(sys, n)


sys.modules["sys"] = sys.modules["usys"] = _Sys()

machine = _Module("machine", WDT=WDT, lightsleep=_lightsleep, idle=lambda: _pass(1000), reset_cause=lambda: 1, PWRON_RESET=1, HARD_RESET=2, WDT_RESET=3, DEEPSLEEP_RESET=4, SOFT_RESET=5, Pin=Pin, ADC=ADC, PWM=PWM, I2C=I2C, SoftI2C=I2C, SPI=SPI, SoftSPI=SoftSPI, DAC=DAC, Timer=Timer, RTC=RTC, unique_id=lambda: b"\x24\x0a\xc4\x00\x00\x01", Signal=Signal, time_pulse_us=_time_pulse_us, bitstream=_bitstream, disable_irq=_disable_irq, enable_irq=_enable_irq, freq=lambda *a: 160000000)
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
    gmtime=_gmtime,
    localtime=_gmtime,
    mktime=_mktime,
    time_ns=lambda: int(_seconds() * 1000000) * 1000,
)
for _n in ("machine", "umachine"):
    sys.modules[_n] = machine
for _n in ("time", "utime"):
    sys.modules[_n] = time
asyncio = _Module(
    "asyncio",
    run=_run,
    sleep=lambda s, result=None: _asleep_us(s * 1000000),
    sleep_ms=lambda ms: _asleep_us(ms * 1000),
    create_task=_task,
    current_task=lambda: _cur[0],
    gather=_gather,
    wait_for=lambda aw, s: _wait_for(aw, None if s is None else s * 1000000),
    wait_for_ms=lambda aw, ms: _wait_for(aw, ms * 1000),
    get_event_loop=lambda *a: _Loop(),
    new_event_loop=lambda *a: _Loop(),
    Task=Task,
    Event=Event,
    ThreadSafeFlag=ThreadSafeFlag,
    Lock=Lock,
    CancelledError=CancelledError,
    TimeoutError=TimeoutError,
)
for _n in ("asyncio", "uasyncio"):
    sys.modules[_n] = asyncio
sys.modules["esp"] = _Module("esp", osdebug=lambda *a: None)
sys.modules["dht"] = _Module("dht", DHTBase=DHTBase, DHT11=DHT11, DHT22=DHT22)
sys.modules["onewire"] = _Module("onewire", OneWire=OneWire, OneWireError=OneWireError)
sys.modules["ds18x20"] = _Module("ds18x20", DS18X20=DS18X20)
sys.modules["neopixel"] = _Module("neopixel", NeoPixel=NeoPixel)
sys.modules["i2c_lcd"] = _Module("i2c_lcd", I2cLcd=I2cLcd)
sys.modules["ssd1306"] = _Module("ssd1306", SSD1306_I2C=SSD1306_I2C)


def _print(*a, sep=" ", end="\n", file=None):
    s = (" " if sep is None else sep).join([str(x) for x in a]) + ("\n" if end is None else end)
    if file is not None and file is not sys.stdout:
        file.write(s)
        return
    # a board sends it over USB at 115200 baud, and waits when it can't keep up
    _hw.text(s)
    _pass(0)


# the line comes from the field under the program's output
def _input(prompt=""):
    _hw.text(str(prompt))
    _hw.listen()
    while True:
        _pass(20000)
        s = _hw.typed()
        if s is not None:
            _hw.text(s + "\n")
            return s


_MISSING = ("network", "bluetooth", "ubluetooth", "aioble", "socket", "usocket", "requests", "urequests", "mqtt", "umqtt", "ssl", "esp32", "espnow", "_thread")
_PARTS = ("UART", "I2S", "TouchPad", "SDCard", "deepsleep", "reset")


def _hint(e):
    s = str(e)
    if isinstance(e, (ImportError, AttributeError)):
        for n in _PARTS:
            if "'%s'" % n in s or s.endswith(" " + n):
                return "machine.%s %s." % (n, _LIMIT)
        for n in _MISSING:
            if "'%s'" % n in s or s.endswith(" " + n):
                return "The module %s %s." % (n, _LIMIT)
    if isinstance(e, ImportError) and s.startswith("no module named '"):
        n = s[17:-1]
        if all([k.isalpha() or k.isdigit() or k == "_" for k in n]):
            return "This library isn't built in. Paste its code below your program, under a line that says: # file: %s.py" % n
    return None


# the lines about this file are of no use to the reader
def _clean(s):
    return "\n".join([l for l in s.split("\n") if "machine_py" not in l and "<stdin>" not in l and "<string>" not in l]).strip()


# "# file: name.py" starts another file, which the program can import. Each file has blank lines for what
# belongs to the others, so an error's line is the one in the editor. This MicroPython has no compiler to
# machine code: the decorators that ask for one only make a real board faster.
def _files(code):
    files = {"main.py": []}
    name = "main.py"
    k = 0
    lines = code.split("\n")

    # the decorator itself, not a text that has one in it
    def native(line, k):
        after = lines[k + 1].strip() if k + 1 < len(lines) else ""
        return line.strip() in ("@micropython.native", "@micropython.viper") and after.startswith(("def ", "async def ", "@"))

    for line in lines:
        w = line.split()
        if len(w) == 3 and w[:2] == ["#", "file:"] and w[2].endswith(".py") and "/" not in w[2]:
            name = w[2]
            files.setdefault(name, [])
        else:
            f = files[name]
            f.extend([""] * (k - len(f)))
            f.append("" if native(line, k) else line)
        k += 1
    return files


# a tab looks like spaces in the editor, but Python tells them apart
def _tabs(code):
    tab = space = 0
    k = 0
    for line in code.split("\n"):
        k += 1
        if line.strip() and line[0] == "\t":
            tab = tab or k
        elif line.strip() and line[0] == " ":
            space = space or k
    if tab and space:
        return "Line %d starts with a tab and line %d with spaces, which look the same here. Use spaces only: delete the space before the text and type it again." % (tab, space)
    return None


# returns the text of the error that ended the program, or None
def _go():
    g = {"__name__": "__main__", "print": _print, "input": _input}
    # for the other files too
    builtins.print = _print
    builtins.input = _input
    try:
        files = _files(_hw.code())
        for n in files:
            if n != "main.py":
                # a driver the program brings takes the place of the built-in one
                if n[:-3] in ("ssd1306", "neopixel", "dht", "onewire", "ds18x20", "i2c_lcd"):
                    sys.modules.pop(n[:-3], None)
                with open(n, "w") as f:
                    f.write("\n".join(files[n]) + "\n")
        exec(compile("\n".join(files["main.py"]) + "\n", "main.py", "exec"), g)
        # interrupts and timers go on after the last line, as on a board
        while _irqs or _timers:
            _pass(60000000, True)
    except SystemExit:
        pass
    except BaseException as e:
        b = io.StringIO()
        sys.print_exception(e, b)
        h = _tabs(_hw.code()) if isinstance(e, IndentationError) else _hint(e)
        _hw.failed(_clean(b.getvalue()) + ("\n" + h if h else ""))
