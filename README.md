# Baby tracker

A simple, private baby tracker that runs in the browser and installs to the iPhone home screen. No account, no server. Everything is stored on the device.

Sections (each can be switched off at the bottom of the page; History always shows every category):

- Breast feeding: left/right timer, pause, recommended start side, edit history
- Time since last feed (breast and bottle together) and a combined "Today's feeds" count
- Bottle feed: volume in mL, time recorded automatically
- Nappy: pee / poo / mixed, time recorded automatically
- Sleep: start/stop, duration in hh:mm, and a live "time awake since last sleep"
- Administered: dropdown of common baby medicines and supplements, plus "Other" for anything else

History shows today's activity by default (newest first), each entry labelled with its category (Feed - breast, Feed - bottle, Nappy, Sleep, Administered). "View all" shows everything grouped by day, and a dropdown filters History to one category.
Colours: green, baby blue, purple lilac, soft yellow, each in light or dark.

## Put it on GitHub Pages

1. Create a new repo and upload everything in this folder (`index.html` must be at the top level).
2. Repo Settings > Pages > Deploy from a branch > `main` / root.
3. Open the Pages link in Safari on the iPhone, then Share > Add to Home Screen.

If you used the old Feeding tracker on the same github.io address, this app copies its breast feed history across the first time it opens (the old data is left untouched). You can also use Data & settings > Restore backup with an old backup file.

## Notes

- Data lives in the browser (IndexedDB). Use Export backup now and then.
- The Administered list is only a logging aid. It gives no dose advice.
- When you change files, bump `CACHE` in `sw.js` so phones pick up the update.
