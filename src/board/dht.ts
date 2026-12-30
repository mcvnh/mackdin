/** What a DHT22 or DHT11 answers to a start pulse, as one message of five bytes. */
import type { NetlistResult } from "../model/netlist";
import type { Circuit, PartInstance } from "../model/types";
import { DHT, DHT_PINS, isDht11 } from "../parts/dht";

const V_MIN = 3;
/** Least time between two readings (s), and how long after power-up the first one works. */
const pauseOf = (p: PartInstance) => (isDht11(p) ? 1 : 2);

const clamp = (v: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(v) || 0));

/** Humidity and temperature, and their sum as a check. */
export function dhtBytes(p: PartInstance): Uint8Array {
  const b = new Uint8Array(5);
  if (isDht11(p)) {
    b[0] = Math.round(clamp(p.params.hum, 20, 90));
    b[2] = Math.round(clamp(p.params.temp, 0, 50));
  } else {
    const h = Math.round(clamp(p.params.hum, 0, 100) * 10);
    const t = Math.round(clamp(p.params.temp, -40, 80) * 10);
    // the sign is the highest bit, not a two's complement
    b.set([h >> 8, h & 255, (Math.abs(t) >> 8) | (t < 0 ? 0x80 : 0), Math.abs(t) & 255]);
  }
  b[4] = b[0] + b[1] + b[2] + b[3];
  return b;
}

type Volt = (net: string) => number;

export class DhtSensors {
  /** sensors that saw the wire low, at the end of the start pulse */
  private called = new Set<string>();
  /** when each answered last (s), and what it said */
  private answered = new Map<string, { t: number; bytes: Uint8Array }>();

  private all(c: Circuit, nl: NetlistResult, volt: Volt) {
    return c.parts
      .filter((p) => p.type === DHT && nl.nets.pinNets.has(p.id))
      .map((p) => {
        const pins = nl.nets.pinNets.get(p.id)!;
        const gnd = volt(pins[DHT_PINS.gnd]);
        return { p, net: pins[DHT_PINS.data], vcc: volt(pins[DHT_PINS.vcc]) - gnd, data: volt(pins[DHT_PINS.data]) - gnd };
      });
  }

  call(c: Circuit, nl: NetlistResult, volt: Volt) {
    this.called = new Set(this.all(c, nl, volt).filter((s) => s.data < 0.8).map((s) => s.p.id));
  }

  /** After the pin has let go of the wire. Null when nothing answers. */
  answer(net: string | undefined, now: number, c: Circuit, nl: NetlistResult, volt: Volt, note: (key: string, text: string) => void): Uint8Array | null {
    const s = this.all(c, nl, volt).find((q) => q.net === net);
    const called = !!s && this.called.has(s.p.id);
    this.called.clear();
    if (!s) return null;
    if (s.vcc < V_MIN) return note(`dht-off-${s.p.id}`, `${s.p.name} can't answer: it needs 3.3 V between VCC and GND, and has ${Math.max(0, s.vcc).toFixed(1)} V.`), null;
    if (s.data < 0.7 * s.vcc) return note(`dht-pull-${s.p.id}`, `${s.p.name} can't answer: nothing pulls DATA up. Put 10 kΩ from DATA to VCC.`), null;
    if (!called) return null;
    const was = this.answered.get(s.p.id);
    if (was && now - was.t < pauseOf(s.p) * 0.99) {
      note(`dht-soon-${s.p.id}`, `${s.p.name} is read again too soon: it measures once in ${pauseOf(s.p)} s, and gives its old values until then.`);
      return was.bytes;
    }
    const bytes = dhtBytes(s.p);
    this.answered.set(s.p.id, { t: now, bytes });
    return bytes;
  }
}
