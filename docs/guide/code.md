# Programming an ESP32 board

Put an ESP32 board in your circuit, write a program for it in MicroPython, and watch the two work together. Press a button on the schematic and the program sees it. Set a pin in the program and an LED lights.

## Try it

1. Open **Examples** and choose **ESP32: button and LED**.
2. Double-click the board. Its program opens in the **Code** tab of the panel on the right. In an embedded circuit it opens below the schematic. There, **Run** at the top runs the program without opening it.
3. Press **Run code**.
4. Hold **SW1**, on the schematic or in the **Actions** list. The LED goes on, and the program prints `on` beside the code.

To change the program, choose **Duplicate to edit** first.

## Write your own

1. Drag **ESP32 board (DevKitC)** from **ICs** onto the schematic. It comes with a program that blinks GPIO 2.
2. Connect one of its **GND** pins to ground, and wire the pins you need.
3. Double-click the board, edit the code and press **Run code**, or `Ctrl`+`Enter` (`Cmd`+`Enter` on a Mac) while you type.

The program is part of the circuit: it is saved, shared and exported with it. Changing it doesn't affect a program that is already running, so press **Run the new code** to use the change.

**Stop** ends the program. The circuit runs on, and the pins stay as the program left them.

> A program never starts by itself, also not in a circuit someone sent you. When you run one, it runs in a closed-off part of your browser, without access to your circuits, your account or the internet.

## What a program can use

| Module | What works |
| --- | --- |
| `machine.Pin` | `IN`, `OUT`, `OPEN_DRAIN`, `PULL_UP`, `PULL_DOWN`, `value()`, `on()`, `off()`, `toggle()`, `irq()` |
| `machine.ADC` | `read()`, `read_u16()`, `read_uv()`, `atten()`, `width()` |
| `machine.DAC` | `write()`, 0 to 255, on GPIO 25 and 26 |
| `machine.PWM` | `freq()`, `duty()`, `duty_u16()`, `duty_ns()`, `deinit()` |
| `machine.I2C`, `SoftI2C` | `scan()`, `readfrom()`, `writeto()`, `readfrom_mem()`, `writeto_mem()` and their relatives |
| `machine.SPI`, `SoftSPI` | `write()`, `read()`, `readinto()`, `write_readinto()`, in all four modes |
| `machine.Timer` | `init()` with `period` or `freq`, `mode` and `callback`; `deinit()` |
| `machine.WDT` | `feed()`. When it isn't fed in time, the program stops with a message; a real board restarts |
| `machine` | `time_pulse_us()`, `lightsleep(ms)`, `Signal`, `bitstream()`, `disable_irq()`, `enable_irq()` |
| `machine.RTC` | `datetime()`, to read or set the clock. It starts at 1 January 2000 |
| `asyncio` | `run()`, `create_task()`, `sleep()`, `sleep_ms()`, `gather()`, `wait_for()`, `Event`, `ThreadSafeFlag`, `Lock` |
| `dht` | `DHT22`, `DHT11`: `measure()`, `temperature()`, `humidity()` |
| `onewire`, `ds18x20` | `OneWire`, and `DS18X20`: `scan()`, `convert_temp()`, `read_temp()` |
| `neopixel` | `NeoPixel`: `strip[i] = (r, g, b)`, `fill()`, `write()` |
| `i2c_lcd` | `I2cLcd`, to write on the 16×2 LCD |
| `ssd1306` | `SSD1306_I2C`, to draw on the OLED display |
| `time` | `sleep`, `sleep_ms`, `sleep_us`, `ticks_ms`, `ticks_us`, `ticks_diff`, `ticks_add`, `time`, `localtime`, `mktime` |
| Built in | `print()`, `input()`, `math`, `random`, `json`, `re`, `struct`, `collections`, `framebuf` |

The names are those of MicroPython on a real ESP32, so you can copy the code to a real board.

**Not simulated:** Wi-Fi, Bluetooth, serial ports, and Arduino C++. A program that uses one of them stops with a message that says so.

## Use a library

A library that isn't in the list goes below your program, in the same editor. Start it with a line that gives its file name:

```python
from blinker import blink
from machine import Pin

blink(Pin(2, Pin.OUT), 3)

# file: blinker.py
import time

def blink(led, times):
    for _ in range(times):
        led.on()
        time.sleep(0.2)
        led.off()
        time.sleep(0.2)
```

On a real board, save each part as a file of that name. The program and its libraries can take 16 KB together. A library that drives a part MackDin doesn't have can be imported, but nothing answers it.

## Ask for something

`input()` waits for a line, as on a real board. A field appears under the output: type in it and press `Enter`. The circuit goes on meanwhile.

```python
from machine import Pin, PWM

led = PWM(Pin(2), freq=1000, duty_u16=0)
while True:
    percent = int(input("Brightness (0 to 100)? "))
    led.duty_u16(max(0, min(100, percent)) * 65535 // 100)
```

## The pins

| Pins | Use |
| --- | --- |
| 4, 13, 14, 16 to 19, 21 to 23, 25 to 27, 32, 33 | Anything digital |
| 32 to 36, 39 and 0, 2, 4, 12 to 15, 25 to 27 | Analog input |
| 34, 35, 36, 39 | Input only, without a pull-up or pull-down |
| 0, 2, 5, 12, 15 | They work, but on a real board their level at power-up changes how it starts. With a pull-up on 12 or a pull-down on 0 it doesn't start your program |
| 1, 3 | The USB serial port of a real board |
| CLK, CMD, D0 to D3 | Taken by the board's own memory: a program can't use them |

- A pin gives 0 V or the board's supply, 3.3 V. Keep its current under 20 mA: 40 mA is the most it can give, and it can take less than that, about 28 mA. Drive motors, relays and lamps through a transistor.
- **More than 3.6 V on a pin damages a real board.** MackDin puts a warning on the board when that happens.
- An analog output, `DAC(Pin(25))` or 26, gives a steady voltage: `write(128)` is half the supply. On a real board it is weak: follow it with an op-amp to drive more than a few kΩ. The simulated one is as strong as a digital pin.
- An analog input reads up to 3.3 V, as in MicroPython 1.26 and later. In older versions it reads only up to about 1 V unless you create it with `atten=ADC.ATTN_11DB`, so it is safest to always write that. The simulated input is ideal; a real one is less exact, most of all near 0 V and 3.3 V.
- Some boards print **VP**, **VN**, **TX** and **RX** at pins 36, 39, 1 and 3. On boards with a WROVER module, 16 and 17 are taken.
- **EN** resets the board. Pull it low and the program stops; let go and it starts again.
- **USB power**, in the board's properties, feeds its **5V** and **3V3** pins. Set it to **Not plugged in** to power the board from your circuit. **Never use both at once:** that can damage a real board or its supply.

## A display and a sensor

Two modules talk to the board over I2C, a bus of two wires: the **OLED display 128×64 (SSD1306)** and the **Temperature sensor (LM75A)**. Connect **SCL** and **SDA** of each to the same two pins of the board, **VCC** to **3V3** and **GND** to ground. Example: **ESP32: thermometer with a display**.

```python
from machine import Pin, I2C
from ssd1306 import SSD1306_I2C

i2c = I2C(0, scl=Pin(22), sda=Pin(21))
oled = SSD1306_I2C(128, 64, i2c)
oled.text("Hello", 0, 0)
oled.show()
```

- On a real board, install the display's driver once: `import mip; mip.install("ssd1306")`.
- `OSError: ENODEV` means that nothing answers at that address. Look at the wiring, the power and the address. `i2c.scan()` lists the addresses that answer.
- The bus is simulated message by message. Each message takes as long as its bits would, but the wires stay high: a scope shows no clock.

## Tilt and motion

The **Motion sensor (MPU-6050)** is an accelerometer and a gyroscope. Connect it like the display, and tilt it with its sliders. Example: **ESP32: bubble level**.

```python
from machine import Pin, I2C
import struct

i2c = I2C(0, scl=Pin(22), sda=Pin(21))
i2c.writeto_mem(0x68, 0x6B, b"\x00")  # wake it up
x, y, z = struct.unpack(">hhh", i2c.readfrom_mem(0x68, 0x3B, 6))
print(x / 16384, y / 16384, z / 16384)  # in g: 0, 0, 1 when it lies flat
```

- It sleeps after power-up, and all its values are 0 until you wake it.
- The registers 0x1B and 0x1C set its ranges: up to 2000 °/s and 16 g.
- A real one has noise and an offset. The simulated one has neither.

## Weather and height

The **Weather sensor (BME280)** measures temperature, humidity and air pressure. Connect it like the display. Example: **ESP32: altimeter**, which has a small driver you can copy.

- It answers at 0x76, or 0x77, as set in its properties.
- It gives raw numbers. A driver turns them into real ones, with the calibration stored in the chip. The usual MicroPython drivers for the BME280 work: add one to your program as a [file](#use-a-library).
- It needs about 10 ms for a measurement. Read sooner, and you get the one before.

## Current and power

The **Current sensor (INA219)** measures the current through a wire and the voltage at its end. Put it in the plus wire of a load: the supply on **VIN+**, the load on **VIN−**. Connect the other pins like the display's. Example: **ESP32: power meter**.

```python
from machine import Pin, I2C
import struct

i2c = I2C(0, scl=Pin(22), sda=Pin(21))
i2c.writeto_mem(0x40, 5, struct.pack(">H", 4096))  # steps of 0.1 mA with the 0.1 Ω shunt
volts = (struct.unpack(">H", i2c.readfrom_mem(0x40, 2, 2))[0] >> 3) * 0.004
amps = struct.unpack(">h", i2c.readfrom_mem(0x40, 4, 2))[0] * 0.0001
print(volts, amps, volts * amps)
```

- It reads up to 26 V and 3.2 A. Its **GND** must be the load's ground too.
- Without the line that writes register 5, the current is always 0.
- The simulated one measures at the moment it is read. A real one averages over half a millisecond.

## The time

The **Clock (DS3231)** has a battery and keeps the time while the board is off. Connect it like the display. Example: **ESP32: clock with a battery**.

```python
from machine import Pin, I2C

i2c = I2C(0, scl=Pin(22), sda=Pin(21))
r = i2c.readfrom_mem(0x68, 0, 7)      # seconds, minutes, hours, weekday, date, month, year
print("%02x:%02x:%02x" % (r[2], r[1], r[0]))  # two decimal digits in each byte
```

- **Time at the start**, in its properties, is your computer's time, a time you type, or a clock that was never set.
- Its time runs with the simulation's. In a circuit that can't keep up, it falls behind real time.
- It has the same address as the motion sensor, 0x68. Set the motion sensor to 0x69 to use both.

## A text display

The **LCD 16×2 (HD44780, I2C)** shows two lines of 16 characters. Connect it like the OLED display. Example: **ESP32: weather on an LCD**.

```python
from machine import Pin, I2C
from i2c_lcd import I2cLcd

i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=100000)
lcd = I2cLcd(i2c, 0x27, 2, 16)  # address, lines, columns
lcd.putstr("Hello")
lcd.move_to(0, 1)               # column, line
lcd.putstr("21.5 " + chr(223) + "C")
```

- On a real board, copy the driver to it: the files `lcd_api.py` and an `i2c_lcd.py` for the ESP32, from the python_lcd library.
- **Most kits have a 5 V display.** On 3V3 its text is too faint to read. On 5V its pull-ups put 5 V on the board's pins, so put a level shifter in SDA and SCL. In its properties, **Made for** sets which kind you have.
- The address is 0x27 or 0x3F on most displays. `i2c.scan()` finds it.

## A strip of colour LEDs

The **NeoPixel strip (WS2812B)** has 1 to 64 LEDs, and one wire from the board sets the colour of each. Connect the pin to **DIN**, **5V** to the board's 5V, and **GND** to ground. Example: **ESP32: rainbow on a NeoPixel strip**.

```python
from machine import Pin
from neopixel import NeoPixel

strip = NeoPixel(Pin(18), 8)
strip[0] = (255, 0, 0)  # red, green, blue: 0 to 255 each
strip[1] = (0, 40, 0)
strip.write()
```

- Nothing changes on the strip before `write()`.
- One LED takes 60 mA when it is fully white, and 8 take 0.48 A. With the board itself, that is more than the 0.5 A of a USB port. For that many white LEDs, use a 5 V supply of their own, with its ground connected to the board's.
- To make a longer strip, connect **DOUT** of one to **DIN** of the next.
- The data sheet asks for 3.5 V on **DIN** when the strip has 5 V, and the board gives 3.3 V. Most strips work with that, and so does the simulated one. If a real one flickers, put a 74AHCT125 in between.
- On a scope each message is one long pulse, as long as its bits would take.

## More outputs

A **Shift register (74HC595)** gives eight outputs for three pins, and more chips in a row give eight more each. Example: **ESP32: a digit on three pins**.

```python
from machine import Pin

data = Pin(23, Pin.OUT)
clock = Pin(18, Pin.OUT, value=0)
latch = Pin(5, Pin.OUT, value=0)

def send(byte):
    for i in range(7, -1, -1):
        data.value(byte >> i & 1)
        clock.on()
        clock.off()
    latch.on()
    latch.off()

send(0b00000101)  # QA and QC high
```

The board can also send the bits by itself, over SPI. The pins above are those of `SPI(2)`:

```python
from machine import Pin, SPI

spi = SPI(2, baudrate=100000)
latch = Pin(5, Pin.OUT, value=0)
spi.write(bytes([0b00000101]))
latch.on()
latch.off()
```

- SPI runs at 250 kHz at most here. The bytes are the same as on a real board, only slower.
- Power it from **3V3**, so that it understands the board's 3.3 V.
- Connect **OE̅** to ground and **SRCLR̅** to **3V3**.
- All its outputs together may give 70 mA: 8 LEDs with 8 mA each.

## Interrupts and timers

A program can have a function called when a pin changes, or every so often, while it does something else:

```python
from machine import Pin, Timer
import time

presses = 0

def pressed(pin):
    global presses
    presses += 1

def show(timer):
    print(presses, "presses")

Pin(4, Pin.IN, Pin.PULL_UP).irq(handler=pressed, trigger=Pin.IRQ_FALLING)
Timer(0).init(period=1000, mode=Timer.PERIODIC, callback=show)

while True:
    time.sleep(1)
```

- Write the function's name without brackets: `handler=pressed`, not `handler=pressed()`.
- They are called while the program sleeps, reads a pin or prints. A loop that does nothing, such as `while True: pass`, never lets them in here, so put a `time.sleep()` in it.
- They go on after the last line of the program, until you press **Stop**.
- Keep these functions short. While one runs, the program and the other ones wait.

## Several things at once

With `asyncio`, a program does several things in turns. Each `await` lets the others go on:

```python
import asyncio
from machine import Pin

async def blink(pin, ms):
    led = Pin(pin, Pin.OUT)
    while True:
        led.toggle()
        await asyncio.sleep_ms(ms)

async def main():
    asyncio.create_task(blink(2, 500))
    asyncio.create_task(blink(4, 180))
    await asyncio.sleep(10)

asyncio.run(main())
```

- Use `await asyncio.sleep_ms()` in a task, not `time.sleep_ms()`: that one stops all of them.
- The program ends when `main()` does, and the other tasks end with it.
- To wake a task from an interrupt, have the handler call `set()` on a `ThreadSafeFlag`, and `await` its `wait()` in the task.

## Temperature and humidity

The **Temperature and humidity sensor (DHT22)** needs one wire: **DATA** to a pin, **VCC** to **3V3** and **GND** to ground. Example: **ESP32: damp room warning**.

```python
from machine import Pin
from dht import DHT22

sensor = DHT22(Pin(4))
sensor.measure()
print(sensor.temperature(), sensor.humidity())
```

- Wait 2 s between two readings, or 1 s for a DHT11. Read sooner, it gives its old values.
- `OSError: ETIMEDOUT` means that nothing answers. Look at the wiring and the power.
- DATA needs a pull-up of about 10 kΩ. Modules with three pins have one; a bare sensor with four doesn't.

## Several thermometers on one wire

The **Temperature sensor (DS18B20)** shares its pin with others of its kind. Connect **DQ** of all of them to one pin, **VDD** to **3V3** and **GND** to ground, and put one 4.7 kΩ resistor from DQ to 3V3. Example: **ESP32: two thermometers on one wire**.

```python
from machine import Pin
import onewire, ds18x20, time

wire = ds18x20.DS18X20(onewire.OneWire(Pin(4)))
sensors = wire.scan()
wire.convert_temp()
time.sleep_ms(750)
for rom in sensors:
    print(wire.read_temp(rom))
```

- **Wait 750 ms after `convert_temp()`.** Read sooner, a sensor gives its old value, which is 85 °C right after power-up.
- `OneWireError` means that nothing answers. Look at the wiring, the power and the pull-up.

## A keypad

The **Keypad (4 × 4)** has sixteen keys on eight wires: four rows, **R1** to **R4**, and four columns, **C1** to **C4**. A key joins its row to its column. Example: **ESP32: code lock with a keypad**.

```python
from machine import Pin

rows = [Pin(n, Pin.OUT, value=1) for n in (23, 22, 21, 19)]
cols = [Pin(n, Pin.IN, Pin.PULL_UP) for n in (18, 5, 17, 16)]

def scan():
    for r in range(4):
        rows[r].value(0)
        down = [c for c in range(4) if cols[c].value() == 0]
        rows[r].value(1)
        if down:
            return "123A456B789C*0#D"[r * 4 + down[0]]
```

Hold a key on the schematic or in the **Actions** list. Only one can be held at a time here. On a real keypad, two keys held in one column connect two rows. With `Pin.OPEN_DRAIN` in place of `Pin.OUT` for the rows, that does no harm, and here it works the same.

## A rotary encoder

The **Rotary encoder (KY-040)** is a knob that turns in clicks, without an end. Connect **+** to 3V3, **GND** to ground, and **CLK**, **DT** and **SW** to three pins. Example: **ESP32: dimmer with a rotary encoder**.

```python
from machine import Pin

clk = Pin(19, Pin.IN)
dt = Pin(18, Pin.IN)
count = 0

def turned(pin):
    global count
    count += 1 if dt.value() else -1

clk.irq(turned, Pin.IRQ_FALLING)
```

- The knob's own button, **SW**, connects to ground and has no pull-up on the module: use `Pin.PULL_UP`.
- Real contacts bounce for a few milliseconds. The simulated ones don't, so add a check for that before you build it.

## A stepper motor

The **Stepper motor with driver (28BYJ-48)** turns in small steps: 2048 are one turn of its shaft. (Many real ones need about 2038. Count yours before you rely on the angle.) Connect **IN1** to **IN4** to four pins, **5V** to the board's 5V, and **GND** to ground. Example: **ESP32: stepper motor**.

```python
from machine import Pin
import time

coils = [Pin(n, Pin.OUT) for n in (19, 18, 5, 17)]
for i in range(512):  # a quarter of a turn
    for k in range(4):
        coils[k].value(k == i % 4 or k == (i + 1) % 4)
    time.sleep_ms(3)
```

- Go through the coils in the opposite order to turn back.
- **Leave at least 2 ms for each step.** Quicker than that, the motor loses steps or stands still, as a real one does.
- Switch all four pins off when it has arrived. Coils that stay on take about 85 mA each and get warm.

## A distance sensor

The **Distance sensor (HC-SR04)** measures 2 cm to 4 m by ultrasound. A 10 µs pulse on **TRIG** starts it, and **ECHO** then stays high for 58 µs for each centimetre. Example: **ESP32: parking sensor**.

```python
from machine import Pin, time_pulse_us
import time

trig = Pin(5, Pin.OUT, value=0)
echo = Pin(18, Pin.IN)

trig.on()
time.sleep_us(10)
trig.off()
us = time_pulse_us(echo, 1, 30000)
print(us * 0.0343 / 2, "cm")
```

- `time_pulse_us` gives -2 when the pulse doesn't come in time, and -1 when it doesn't end in time.
- The usual HC-SR04 works at 5 V, and so does its **ECHO**. Put 1 kΩ between ECHO and the pin, and 2 kΩ from the pin to ground. The **HC-SR04P** works from **3V3** and needs neither: choose it under **Model**.

## A servo

The **Servo motor (SG90)** turns to an angle that the length of a pulse sets: 0.5 ms for 0°, 2.5 ms for 180°, about 50 times a second. Example: **ESP32: servo and knob**.

```python
from machine import Pin, PWM

servo = PWM(Pin(18), freq=50)
servo.duty_ns(1500000)  # 1.5 ms: 90 degrees
```

- Set `freq=50`. With PWM's usual 5000 Hz the pulses are too short for a servo, and it doesn't move.
- Power it from **5V**, not from **3V3**: it takes 0.2 A while it moves. Two servos need a 5 V supply of their own, with its ground connected to the board's.

## A motor in both directions

The **Motor driver (H-bridge)** is one channel of an L298N or TB6612 module: choose which under **Chip**. Put the motor between **OUT1** and **OUT2** and its supply on **VS**. Connect the supply's ground to the board's. Example: **ESP32: motor both ways**.

```python
from machine import Pin, PWM

in1 = Pin(19, Pin.OUT)
in2 = Pin(18, Pin.OUT)
speed = PWM(Pin(5), freq=100, duty=0)

def drive(percent):  # -100 to 100
    in1.value(percent > 0)
    in2.value(percent < 0)
    speed.duty_u16(abs(percent) * 65535 // 100)

drive(-60)
```

| | L298N | TB6612 |
| --- | --- | --- |
| Takes from the motor's voltage, at 1 A | about 2.5 V | about 0.5 V |
| **IN1** and **IN2** both high | brakes | brakes |
| **IN1** and **IN2** both low | brakes | runs out |
| **EN** low | runs out | brakes, or runs out with both inputs low |
| Current for one motor | 2 A | 1.2 A |

A motor takes the most current when it stands still, so compare that with the driver's limit. The Log warns when the driver gives too much.

## A joystick

The **Joystick (KY-023)** has two potentiometers and a button. Connect the pin marked **+5V** to **3V3**, because the ESP32's inputs take 3.3 V at most. Connect **VRX** and **VRY** to pins 32 to 39, and **SW** to a pin with `Pin.PULL_UP`.

```python
from machine import Pin, ADC

x = ADC(Pin(34), atten=ADC.ATTN_11DB)
button = Pin(32, Pin.IN, Pin.PULL_UP)
print(x.read_u16() - 32768, button.value())  # 0 in the middle, and 0 when pressed
```

A real stick is a few per cent off in the middle. Treat small values as zero, or the motor creeps.

## A motion detector

The **Motion detector (PIR)** gives 3.3 V on **OUT** while something moves, and for a few seconds after. Read it like a button. It needs 4.5 V or more on **VCC**, so connect that to **5V**. Example: **ESP32: motion alarm**.

Set how long OUT stays high under **Stays on for**. A real one has a knob for it, and needs up to a minute after power-up before you can trust it.

## Time

The program and the circuit share one clock, so `sleep(1)` is a second of the simulation. The speed at the top left starts at real time. Choose a slower one to watch something quick.

Three things to know:

- **Use `time.sleep_ms()` in loops.** Without it a loop that watches a pin takes more work than your computer can do in real time.
- **A loop that does nothing**, such as `while True: pass`, stops simulated time. The Code tab says so, and **Stop** ends it.
- **PWM is hard work for the simulator.** Small loads run at real time up to about 1 kHz. A motor with a MOSFET needs about 100 Hz. Above 20 kHz the program stops with a message.

Calculations take no simulated time. Pin changes, readings and `print()` take a little, but not exactly as long as on a real board, so don't use the simulation to judge signals of a few microseconds.

## Record it and play it back

**Record 3 s**, next to **Run code**, runs the program for that long as fast as the simulator can, and shows the result as a transient run: plot it, measure it with cursors, or press **▶ Play on schematic** to watch it at any speed. The length is the **Stop time** of the **Transient** analysis, or 3 s until you set one.

You can't press a button on the schematic during a recording. Give a push button a **Transient: press for** time instead.

## Where it doesn't run

With **Live values** set to **Steady**, and when you run a DC, AC, noise or transient analysis yourself, the program doesn't run and every pin is an open input. It doesn't run in lessons or with a custom netlist either.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| An error in red, and a marked line | The last line says what is wrong. The marked line is where |
| "GPIO 19 isn't connected to anything" | The program reads a pin with no wire on it. Check the number |
| A button that always reads 0 | Add `Pin.PULL_UP` and connect the button between the pin and ground |
| "runs at 200 ms/s" | The circuit is slower than real time. Lower the PWM frequency, or sleep longer in loops |
| "Waiting for a complete circuit" | Something is missing, such as ground. The Log tab names it |
| A warning about memory | The program keeps more and more: usually a list that only grows. It can have 128 MB, but a real ESP32 has less than 1 MB |

## Limits

One board in a circuit, not inside a component, and 16 KB of code. The output keeps the last 1,000 lines.

## On a breadboard and a PCB

The board is 25.4 mm wide between its pin rows, so on one breadboard it leaves free holes along one side only. [Breadboard layout](breadboard.md) turns the side with more of your wires to those holes. The other pins need flat wires under the board: they are drawn dashed, and the build checklist has you put them in first. For a PCB, the [KiCad export](pcb-export.md) gives it Espressif's own footprint.
