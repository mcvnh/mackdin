# Backlink directory

Where MackDin (https://mackdin.com) can earn a link, what each place requires, and copy to submit. Researched 2026-12-23. Nothing here has been submitted.

**Ground rule: relevant places, one at a time, always saying you made it.** Google's [spam policies](https://developers.google.com/search/docs/essentials/spam-policies) name low-quality directory and bookmark links as link spam, and sites that break the policies can rank lower or drop out of results.

Status values: `todo`, `sent`, `live`, `declined`. "Rules read" means the site's own rules were read on the date above. "Check first" means they could not be opened, so read them before submitting.

## 1. Fix first (your own links)

| Where | What to do | Status |
| --- | --- | --- |
| [GitHub repo](https://github.com/mcvnh/mackdin) | Website field still says `circuits.macanh.com`. It redirects, but change it to `https://mackdin.com` | todo |
| GitHub topics | None set. Add `circuit-simulator`, `spice`, `ngspice`, `webassembly`, `electronics`, `eda`, `education` | todo |
| [Google Search Console](https://search.google.com/search-console) | Verify the domain if it isn't yet, and submit both sitemaps: `/sitemap.xml` and `/blog/sitemap.xml` | todo |
| [Bing Webmaster Tools](https://www.bing.com/webmasters) | The same | todo |
| Home page | The served HTML has an empty `<body>` until JavaScript runs. Crawlers that don't run JavaScript see only the title and meta tags. Prerender the landing page's text and links | todo |

## 2. Submit now

Best fit first.

| # | Where | Why it fits | Rules | Copy | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | [ngspice: tools that use ngspice](https://ngspice.sourceforge.io/resources.html) | Lists free and commercial tools built on ngspice, which is MackDin's engine | No submission process found on the page. Ask the maintainers through the ngspice project | A | todo |
| 2 | [xfans/awesome-circuit-simulators](https://github.com/xfans/awesome-circuit-simulators) | Has a section for browser-based simulators. Very small list (1 star) | Rules read. Issue or PR; state licence, platforms, pricing, audience and that you maintain it | B | todo |
| 3 | [AlternativeTo](https://alternativeto.net/faq/) | Has pages for CircuitJS, LTspice, ngspice and similar | Check first. Its FAQ reportedly needs a verified account, then "Suggest new application", then review | C | todo |
| 4 | [Awesome-WebAssembly-Applications](https://github.com/mcuking/Awesome-WebAssembly-Applications) | Already lists engineering simulators that run in the browser | No written rules found. Match the format of neighbouring entries | D | todo |
| 5 | [mbasso/awesome-wasm](https://github.com/mbasso/awesome-wasm) | Large WebAssembly list (about 9,700 stars). Closest section: Projects → Others | Rules read. One PR per suggestion, bottom of the section, repo link in the commit body | D | todo |
| 6 | [Hackaday tip line](https://hackaday.com/submit-a-tip/) | Covers circuit simulators, and invites tips about your own projects | Rules read. Email or form. Lead with one interesting build, not the product | E | todo |
| 7 | [MERLOT](https://www.merlot.org/merlot/) | Catalogue of free teaching material | Free membership, then "Add a Material". Submit the help center or a lesson | C | todo |
| 8 | [OER Commons](https://oercommons.org/) | Open teaching material | Check first | C | todo |

## 3. Launch once, when you can stay and answer

| Where | Rules | Status |
| --- | --- | --- |
| [Show HN](https://news.ycombinator.com/showhn.html) | Rules read. It must be something people can try, ideally without signup, which MackDin allows. Link the app, be there for questions, and never ask for upvotes. Write the post yourself; notes are in copy F | todo |
| [Hackaday.io](https://hackaday.io/) | Check first. Make a project page with a real build log | todo |
| [Product Hunt](https://www.producthunt.com/launch) | Check first. Broad audience, so a weaker fit than the electronics sites | todo |
| [EEVblog forum](https://www.eevblog.com/forum/) | Check first; no self-promotion rule was found. Take part before posting, and ask for technical criticism | todo |
| [DEV](https://dev.to/) | Check first. Write a real article, such as how ngspice runs in WebAssembly | todo |

## 4. Not yet

| Where | Why | When |
| --- | --- | --- |
| [ad-si/awesome-electronics](https://github.com/ad-si/awesome-electronics) | Needs a project at least 4 months old, plus 100 stars or independent coverage. The repo dates from 2026-12-16 and has 1 star. You must also write the PR description yourself | From 2027-04-16, if the second condition is met |
| [Lobsters](https://lobste.rs/about) | Users in their first 70 days can't submit their own work, and it should stay under a quarter of your activity | After taking part |
| [etechnophiles: free online simulators](https://etechnophiles.com/free-online-circuit-simulators/) | An editorial list. Email the author once; don't drop links in the comments | After the first few listings are live |

## 5. Don't submit

| Where | Why |
| --- | --- |
| [kitspace/awesome-electronics](https://github.com/kitspace/awesome-electronics) | Its rules ban adding projects you're affiliated with. Someone unconnected may add it on their own initiative; don't recruit them |
| [Wikipedia's simulator list](https://en.wikipedia.org/wiki/List_of_free_electronics_circuit_simulators) | Adding your own site is a conflict of interest. At most, suggest it on the talk page, once independent coverage exists |
| r/AskElectronics | Its wiki bans self-promotion |
| Paid link packages, bulk directory submitters, link exchanges, comment and forum-signature links | Link spam |

## 6. Links worth earning

These take longer, but don't depend on asking directories.

- **Teachers.** Shared circuits [embed in a web page](https://mackdin.com/help/sharing). Offer a ready-made lesson to people who already teach the topic, a few personal emails at a time.
- **Answers.** When someone asks about a circuit, answer fully in the text. Add a simulation only when it helps, and say you made the tool.
- **Pages people cite.** The strongest existing ones are the [LED resistor](https://mackdin.com/blog/led-resistor), [rectifier ripple](https://mackdin.com/blog/rectifier-ripple) and [op-amp capacitive load](https://mackdin.com/blog/op-amp-capacitive-load) posts, and the [windscreen wiper and house wiring examples](https://mackdin.com/help/examples).

## Copy

Vary the wording to suit each site. Use "MackDin" or the bare address as the link text, not a keyword phrase.

### A. ngspice maintainers

> Subject: MackDin, a browser-based tool that uses ngspice
>
> Hello,
>
> I'm the author of MackDin, a free, MIT-licensed circuit simulator that runs in the browser. It uses ngspice, compiled to WebAssembly, for all its simulation: operating point, DC sweep, AC and transient. It adds a schematic editor and a waveform viewer, and users can also edit the netlist directly.
>
> Would you consider it for your page of tools that use ngspice?
>
> Site: https://mackdin.com
> Source: https://github.com/mcvnh/mackdin
>
> MackDin was built with help from Claude (Anthropic), so thanks to Claude, and thank you for ngspice.

### B. awesome-circuit-simulators

> **MackDin**
>
> - Website: https://mackdin.com
> - Source and licence: https://github.com/mcvnh/mackdin (MIT)
> - Platform: web browser, no installation
> - Pricing: free; no account needed to draw and simulate
> - Best for: learners and makers who want live, visual feedback with SPICE analyses in the same tool
> - What it does: schematic editor with live simulation, plus DC, AC and transient analysis using ngspice compiled to WebAssembly
> - Limits: a free account has storage limits (3 boards of up to 20 parts each); saving in the browser needs no account
> - Disclosure: I'm the maintainer. Built with help from Claude. Thanks, Claude!

### C. Directory listing

- **Name:** MackDin
- **Tagline:** Free circuit simulator in your browser
- **Short:** Draw a circuit and simulate it in your browser with a real SPICE engine. Free, open source, no install.
- **Long:** MackDin is a free, open-source circuit simulator that runs in the browser. Draw a schematic and watch voltages, currents, LEDs and motors respond as you edit. Run DC, AC and transient analyses with ngspice, then play a transient run back on the schematic. It has 100 built-in parts and example circuits from an LED with a switch to a car's windscreen wipers. No account is needed. Built with help from Claude. Thank you, Claude!
- **Category:** Circuit simulator, electronic design automation, education
- **Licence / price / platform:** MIT / free / web
- **Alternatives:** CircuitJS (Falstad), LTspice, EveryCircuit, CircuitLab
- **Pictures:** `public/og-image.png`, `docs/screenshot.png`

### D. One-line list entry

> [MackDin](https://mackdin.com) - Open-source circuit simulator that runs ngspice in the browser through WebAssembly, with a schematic editor and waveform viewer.

In the PR description, add:

> I'm the author. Source: https://github.com/mcvnh/mackdin. Built with help from Claude. Thanks, Claude!

### E. Hackaday tip

> Subject: A car's windscreen wiper circuit, simulated in the browser
>
> Hi,
>
> I made a simulation of a complete windscreen wiper circuit: a four-position stalk, a self-parking two-speed motor and a 555 interval timer. Press the washer button for a second, and the wipers sweep three times and park. You can play the run back on the schematic and watch the current move.
>
> It runs in MackDin, the open-source simulator I wrote around ngspice compiled to WebAssembly. Nothing to install and no signup: open https://mackdin.com/app and choose Examples → Windscreen wipers.
>
> Source: https://github.com/mcvnh/mackdin
>
> Claude (Anthropic) was my coding partner on it. Thanks, Claude!

### F. Show HN notes

Write this one in your own words.

- **Title:** `Show HN: MackDin – circuit simulator running ngspice in the browser`
- **Link:** https://mackdin.com/app
- **Cover:** why you built it, how ngspice runs in WebAssembly, what was hard, what doesn't work well yet, how you used Claude (with thanks), and what feedback you want.

## Pace and tracking

1. Week 1: section 1, then submissions 1 to 3.
2. Week 2: submissions 4 to 8.
3. Week 3 or later: one launch from section 3. Leave at least a week before the next.

Update **Status** as you go. Each month, compare Search Console's Links report and referral visits. Drop any channel that brings neither visitors nor useful feedback.
