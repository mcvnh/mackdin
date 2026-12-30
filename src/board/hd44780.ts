/**
 * A character display as most kits have it: an HD44780 controller with 2 lines of 16 characters, whose four data
 * lines, RS, RW, E and backlight hang on the eight outputs of a PCF8574, an I2C chip.
 */

/** Characters from 0x20, five columns each, the lowest bit at the top. */
const FONT =
  "0000000000 00005f0000 0007000700 147f147f14 242a7f2a12 2313086462 3649562050 0008070300 001c224100 0041221c00 2a1c7f1c2a 08083e0808 0080703000 0808080808 0000606000 2010080402 " +
  "3e5149453e 00427f4000 7249494946 2141494d33 1814127f10 2745454539 3c4a494931 4121110907 3649494936 464949291e 0000140000 0040340000 0008142241 1414141414 0041221408 0201590906 " +
  "3e415d594e 7c1211127c 7f49494936 3e41414122 7f4141413e 7f49494941 7f09090901 3e41415173 7f0808087f 00417f4100 2040413f01 7f08142241 7f40404040 7f021c027f 7f0408107f 3e4141413e " +
  "7f09090906 3e4151215e 7f09192946 2649494932 03017f0103 3f4040403f 1f2040201f 3f4038403f 6314081463 0304780403 6159494d43 007f414141 15167c1615 004141417f 0402010204 4040404040 " +
  "0003070800 2054547840 7f28444438 3844444428 384444287f 3854545418 00087e0902 18a4a49c78 7f08040478 00447d4000 2040403d00 7f10284400 00417f4000 7c04780478 7c08040478 3844444438 " +
  "fc18242418 18242418fc 7c08040408 4854545424 04043f4424 3c4040207c 1c2040201c 3c4030403c 4428102844 4c9090907c 4464544c44 0008364100 0000770000 0041360800 08082a1c08 081c2a0808";
const GLYPHS = FONT.split(" ").map((g) => [0, 1, 2, 3, 4].map((k) => parseInt(g.slice(2 * k, 2 * k + 2), 16)));
/** the few of its other characters that programs use: degree, micro, ohm, and a full block */
const MORE: Record<number, number[]> = { 0xdf: [0, 7, 5, 7, 0], 0xe4: [0xfc, 0x20, 0x20, 0x10, 0x3c], 0xf4: [0x5c, 0x62, 0x02, 0x62, 0x5c], 0xff: [255, 255, 255, 255, 255] };

const [RS, RW, E, LIGHT] = [1, 2, 4, 8];
const COLS = 16;

export class Lcd1602 {
  /** the PCF8574's outputs: all high when it gets power */
  private port = 0xff;
  /** 40 characters for each line, of which 16 show */
  private text = new Uint8Array(80).fill(0x20);
  /** eight characters of the program's own, a byte for each row */
  private own = new Uint8Array(64);
  /** where the next byte goes: a place in the text, or in its own characters */
  private at = 0;
  private toOwn = false;
  private step = 1;
  private follow = false;
  private shift = 0;
  private shown = false;
  private cursor = false;
  private block = false;
  private lines = 1;
  /** after power-up it listens to eight wires, of which four are connected; the program then tells it to use four */
  private nibbles = false;
  private high: number | null = null;
  /** the program reads the second half of a byte */
  private second = false;
  /** 3.3 V on a 5 V display: it works, but nobody can read it */
  faint = false;

  write(b: Uint8Array) {
    for (const v of b) {
      // it takes what is on the wires when E falls
      if (this.port & E && !(v & E)) {
        const data = (this.port & RS) !== 0;
        if (!(this.port & RW)) this.take(this.port >> 4, data);
        else if (this.nibbles) {
          this.second = !this.second;
          if (!this.second && data) this.move(this.step);
        }
      }
      this.port = v;
    }
  }

  read(n: number) {
    let v = this.port;
    if (v & RW && v & E) {
      // it answers on the four wires: its text, or that it isn't busy (the highest bit) and where it is
      const place = this.toOwn ? this.at : this.at < 40 ? this.at : this.at + 24;
      const all = v & RS ? (this.toOwn ? this.own : this.text)[this.at] : place;
      v &= ((this.second ? all & 15 : all >> 4) << 4) | 15;
    }
    return new Uint8Array(n).fill(v);
  }

  private take(four: number, data: boolean) {
    if (!this.nibbles) return this.byte(four << 4, data);
    if (this.high === null) this.high = four;
    else {
      const v = (this.high << 4) | four;
      this.high = null;
      this.byte(v, data);
    }
  }

  private move(by: number) {
    if (this.toOwn) this.at = (this.at + by) & 63;
    else this.at = (this.at + by + 80) % 80;
  }

  private byte(v: number, data: boolean) {
    if (data) {
      if (this.toOwn) this.own[this.at] = v & 31;
      else this.text[this.at] = v;
      this.move(this.step);
      if (this.follow && !this.toOwn) this.shift = (this.shift + this.step + 40) % 40;
    } else if (v & 0x80) {
      // 0x00 to 0x27 are the first line, 0x40 to 0x67 the second
      this.toOwn = false;
      this.at = Math.min(v & 0x3f, 39) + (v & 0x40 ? 40 : 0);
    } else if (v & 0x40) {
      this.toOwn = true;
      this.at = v & 63;
    } else if (v & 0x20) {
      this.nibbles = !(v & 0x10);
      this.high = null;
      this.lines = v & 8 ? 2 : 1;
    } else if (v & 0x10) {
      const by = v & 4 ? 1 : -1;
      if (v & 8) this.shift = (this.shift - by + 40) % 40;
      else this.move(by);
    } else if (v & 8) {
      this.shown = (v & 4) !== 0;
      this.cursor = (v & 2) !== 0;
      this.block = (v & 1) !== 0;
    } else if (v & 4) {
      this.step = v & 2 ? 1 : -1;
      this.follow = (v & 1) !== 0;
    } else if (v) {
      if (v === 1) {
        this.text.fill(0x20);
        this.step = 1;
      }
      this.toOwn = false;
      this.at = 0;
      this.shift = 0;
    }
  }

  /** The columns of a character. */
  private glyph(c: number): number[] {
    if (c < 16) return [0, 1, 2, 3, 4].map((x) => Array.from({ length: 8 }, (_, y) => ((this.own[(c & 7) * 8 + y] >> (4 - x)) & 1) << y).reduce((s, w) => s | w, 0));
    return MORE[c] ?? GLYPHS[c - 0x20] ?? GLYPHS[0];
  }

  /** The characters in the bits of a 128×64 picture: 6 by 9 for each, from the top left. */
  screen() {
    const bits = new Uint8Array(1024);
    const seen = this.shown && !this.faint;
    for (let row = 0; seen && row < this.lines; row++)
      for (let col = 0; col < COLS; col++) {
        const place = row * 40 + ((col + this.shift) % 40);
        const here = !this.toOwn && place === this.at;
        const g = here && this.block ? MORE[0xff] : this.glyph(this.text[place]);
        for (let x = 0; x < 5; x++)
          for (let y = 0; y < 8; y++) {
            if (!((g[x] >> y) & 1) && !(here && this.cursor && y === 7)) continue;
            const [px, py] = [col * 6 + x, row * 9 + y];
            bits[py * 16 + (px >> 3)] |= 0x80 >> (px & 7);
          }
      }
    return { on: (this.port & LIGHT) !== 0, bits };
  }
}
