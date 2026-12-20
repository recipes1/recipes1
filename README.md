# Kitchen Recipes

A recipe screensaver and recipe list for a kitchen tablet. The list lives in `recipes.json` in this repository. When a recipe is added, a GitHub Action reads the recipe page, saves its social-share photo to `img/`, fills in the name and site, and republishes the page.

## Files

| File | Purpose |
|---|---|
| `index.html`, `app.css`, `app.js` | The app |
| `recipes.json` | Recipe list and shared display settings |
| `manifest.webmanifest`, `sw.js`, `icons/` | Lets Chrome install it and list it in the Share menu; offline copy |
| `scripts/enrich.mjs` | Fetches photo and name for new recipes |
| `.github/workflows/update-and-publish.yml` | Runs the script, then publishes to GitHub Pages |

## 1. GitHub (on a computer)

1. Create a separate GitHub account for the gift.
2. Create a **public** repository, e.g. `kitchen-recipes`.
3. Upload the files. In a brand-new empty repository there is no `main` branch yet; on the repository's start page, click the **uploading an existing file** link. (If the repository already has a README, use **Add file → Upload files** instead.) Unzip first, then drag in everything *inside* the `kitchen-recipes` folder, except the `.github` folder. Choose **Commit directly to the main branch** and commit. This first commit creates `main`.
4. **Add file → Create new file**: name it `.github/workflows/update-and-publish.yml` and paste in that file's contents. (Folders starting with a dot are often hidden in file pickers, so this is the reliable way.)
5. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
6. **Actions** tab: open *Update recipes and publish* → **Run workflow**. When it finishes, the site is at `https://<account>.github.io/<repository>/`.

## 2. Access key (lets the tablet edit the list)

Account **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**:

- Repository access: **Only select repositories** → this repository
- Permissions → Repository → **Contents: Read and write**
- Expiration: **No expiration** (available for personal-account tokens)

Copy the key. It's shown once.

## 3. Chrome on the tablet (for Share)

1. Open the site in Chrome → menu → **Add to home screen** / **Install app**.
2. Open the installed app → **All recipes → Settings → This device** → paste the key → **Save and test**.
3. To add a recipe: on any recipe page in Chrome, **Share → Recipes → Add recipe**. The photo and name appear about a minute later.

### Search online and save inside Fully Kiosk (needs Fully PLUS)

**All recipes → Search online** opens a Google search inside Fully Kiosk. To get a **Save recipe** button on every page you browse to there:

1. In the app: **Settings → Save button in Fully Kiosk → Copy Fully Kiosk code.**
2. In Fully Kiosk: **Settings → Advanced Web Settings → Inject JavaScript**, paste, save. After any app update that changes these buttons, copy and paste the code again.

Every page then shows **Back** (previous page), **Recipes** (back to the app) and **Save recipe** (Google's own pages show only Back and Recipes). Save recipe opens the app's Add screen with the name and photo filled in. The photo shows right away from the recipe site, and GitHub then tries to keep its own copy; if the site blocks GitHub, the photo keeps loading from the site.

### Save recipe bookmark (for sites that block automatic photo lookup)

Some recipe sites (keto.recipes, for one) block GitHub's servers, so the photo and name can't be filled in automatically. The **Save recipe** bookmark reads them in your own browser instead.

1. In the app: **All recipes → Settings → Save recipes from the browser → Copy Save recipe bookmark.**
2. Bookmark any page, edit the bookmark, name it **Save recipe**, and replace its address with the copied text.
3. On a recipe page: on a computer, click the bookmark. In Chrome on Android, type **Save recipe** in the address bar and tap the bookmark in the suggestions.
4. The app opens with the name and photo filled in. Check them and tap **Add recipe**.

The browser must have the access key saved (step 3 above), and pop-ups must be allowed for the recipe site if Chrome blocks the app from opening.

## 4. Fully Kiosk Browser (the display)

Set the **Start URL** to the site address. Then open the app's **Settings** and enter the key here too: Fully Kiosk and Chrome keep separate storage.

Fully Kiosk settings to set and test (watch for a PLUS watermark on each):

- **Two timeouts, set to match.** The app's *Return to screensaver* time (Settings, default 30 minutes, 1–720) only runs while the app itself is on screen. Fully Kiosk's **Web Auto Reload → Auto Reload on Idle** (in seconds; 30 minutes = 1800) covers time spent on a recipe website. Also turn on **Skip Auto Reload if Showing the Start URL** so the screensaver isn't reloaded while it's already showing, and leave **Load Current Page on Auto Reload** off. If the two times differ, the shorter one decides when the app's own screens return to the screensaver.
- Keep the screen on, and launch on boot.
- Turn off Fully's own screensaver; the app is the screensaver.
- **Recipe app button:** add the recipe app to Fully's **Universal Launcher**, then in the app's Settings set *Recipe app button name* (e.g. "Keto Recipes"). The button opens `fully://launcher`.
- Leave **Enable JavaScript Interface** off. Fully's documentation warns it lets any loaded website read local files and change device settings, and this tablet visits many recipe sites.

## Changing things later

- On the screensaver, swipe left for the next recipe, swipe right for the previous one, and tap the recipe's title box to open it (taps on the photo itself don't open anything). Any touch or swipe holds the current slide for the pause time (default 30 seconds) before the rotation continues.
- Display settings (seconds per photo, pause after a touch, return-to-screensaver time, text size, night hours, app button) are in the app's **Settings** and apply to every device showing the list.
- `recipes.json` can also be edited on github.com directly. Each change is a commit, so any mistake can be undone from the history.
- **Download backup** in Settings saves the whole list as a file; **Restore from backup** puts it back.

## Copying for someone else

Mark this repository as a template (**Settings → Template repository**). A new copy needs its own account, Pages switched to GitHub Actions, and its own key.
