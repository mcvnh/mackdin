# MackDin — EE review: open items

The review was a hands-on session on 2026-12-21: a 2N3904 LED driver, a TL072 Sallen-Key low-pass, and a 230 V → 5 V 7805 supply with a line sweep and a KiCad export. All its fixes are done. They are in git history: `43f3b0b` and the commit that follows it. Only the items below are still open.

- **Vendor op-amp models.** The built-in TL072, LM358 and similar parts are generic macromodels. Shipping maker models (for example TI's TL072, which covers noise, CMRR, output current limit and phase reversal) needs each vendor's licence checked first. Until then, users can bring their own models through "Import a SPICE model".
- **Mains checklist beyond the fuse.** The app now warns about mains with no fuse. Still missing: a MOV across the input and protective earth on the transformer or metal case, in both the design checks and the PCB export.
- **Corner table columns you choose.** The table shows each signal's lowest value, highest value and widest swing, each with the run it came from. It doesn't yet let you pick a measurement per column, such as ripple from the cursors or a part's power.

From the [review of 2026-12-22](ee-feedback-2026-12-22.md), most useful first:

- **Switching and conduction loss shown separately** for a MOSFET, to choose the gate resistor and the frequency.
