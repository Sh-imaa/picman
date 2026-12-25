# Picman

A small photo app that runs in the phone's browser and works offline. No accounts, no server, no tracking.

**Open it:** https://sh-imaa.github.io/picman/

- **Notan** turns a photo into 2, 3 or 4 flat tones, like a brush and ink drawing. **Detail** goes from a few bold shapes to finer strokes.
- **Collage** puts up to 9 photos and text in one picture, placed freely and whole, with alignment lines, or cropped to fit a grid. Each photo can be cropped, and so can the whole picture when you save it.
- **Study** has two tools for getting from photo to paper. *Line drawing* turns a photo into clean outlines to print and trace. *Compare my work* puts a photo of your drawing or painting next to the reference, over it with a fade, or under a wipe. Drag and pinch right on the picture to line the two up, with opacity, size and rotate sliders beside it and a black and white view. Photos can be cropped in every tool.
- **Sign** adds your signature to any picture you make with one tap. Draw it or type it once; then move it, resize it or change its colour on each picture.
- **Saved** keeps your work on the phone, with backup and restore to a JSON file.

## Install

- **iPhone:** open the link in Safari, tap Share, then Add to Home Screen.
- **Android:** open the link in Chrome, tap the ⋮ menu, then Add to Home screen (or Install app).

Install first, then start working: on iPhone the installed app and Safari keep separate data.

## Good to know

- Photos never leave the phone. Your originals are not changed. Copies inside the app, and pictures you save, are at most 2400 px on the long side.
- Deleting the app or clearing the browser's site data deletes saved work. Use **Saved > Back up** now and then.

## Fonts

The fonts in `fonts/` are bundled so text works offline. Each is under the SIL Open Font License; the licence files are next to them.

## Change it

Plain HTML, CSS and JavaScript, with no build step. To try it locally:

    python3 -m http.server 8000

Then open http://localhost:8000. Push to `main` and GitHub Pages publishes it. The phone shows the new version the second time you open the app.
If you add a file, also add it to `FILES` in `sw.js` so it works offline.
