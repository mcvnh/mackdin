---
name: feature-video
description: Update the narrated 60-second MackDin feature video (docs/mackdin-60s.mp4) so that it shows what the app can do today. Use when the user asks to make, change or refresh the feature, promo or demo video, asks whether it is up to date, or when a release adds something worth showing.
---

# The feature video

The video is made in code from the real app. Never edit the .mp4.

| File | What it holds |
| --- | --- |
| `scripts/demo-features-story.mjs` | The scenes, what is said and shown, the camera. Edit this one |
| `scripts/demo-features-record.mjs` | How each scene is filmed in the app |
| `scripts/demo-features-voice.mjs` | The narrator (a local speech model; set-up is described at the top) |
| `scripts/demo-features.mjs` | The stage, the music and the mix |
| `scripts/demo-features.json` | What the app had when the video was last made. Written by the script |

## Steps

1. Run `node scripts/demo-features.mjs --check`. It lists the examples, parts and `feat` commits since the last video. If there are none, say so and stop.
2. Decide which are worth a scene: something a newcomer would see and want. The numbers and the wall of examples update by themselves, so most new parts need nothing.
3. For a new scene, film it in `SCENES` in the record script. An ESP32 example usually needs only a line with `device(...)`. Then add it to the story and take its frames from the weakest scene: the total stays 1,800 frames, in steps of 15. The script stops with a message if the frames don't add up or two lines overlap.
4. Start the dev server on port 5179 and render: `node scripts/demo-features.mjs`. This takes a few minutes, so run it in the background. To try things quickly, keep the footage with `DEMO_DIR`, reuse it with `SKIP_FILMING=1`, and look at single frames with `ONLY=300,900`.
5. Look at a contact sheet of the result. Check that nothing important is cropped, that captions can be read, and that every claim is true of the app as filmed.
6. Once the user is happy with it, store it and remake the landing page's copy (below).

## Where the video is kept

The full-size video is in R2, not in git (`.gitignore`): each version is about 30 MB, and git would keep them all. Visitors never load it. Get it or replace it with:

```bash
npx wrangler r2 object get opencircuits-share-images/videos/mackdin-60s.mp4 --remote --file docs/mackdin-60s.mp4
npx wrangler r2 object put opencircuits-share-images/videos/mackdin-60s.mp4 --remote --file docs/mackdin-60s.mp4 --content-type video/mp4
```

Replacing it can't be undone, so ask the user first.

The landing page plays a smaller copy, which is in git. Remake it and its first picture with:

```bash
ffmpeg -y -i docs/mackdin-60s.mp4 -vf scale=1280:-2:flags=lanczos -c:v libx264 -preset veryslow -crf 27 -pix_fmt yuv420p -c:a aac -b:a 112k -movflags +faststart public/videos/mackdin.mp4
ffmpeg -y -ss 3.3 -i docs/mackdin-60s.mp4 -vf scale=1280:-2 -frames:v 1 -q:v 4 public/videos/mackdin.jpg
```

## Rules

- Show only what the app really does. No mock-ups, and no numbers typed by hand: take them from `facts`.
- Write technical names the way they are said in the spoken text (`E S P thirty-two`, `L T spice`, `Key Cad`) and correctly in the shown text.
- No credit to Claude in the video: the user had it removed.
- You can't hear the result. Say so, and ask the user to listen.
