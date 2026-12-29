# Recipe Box

A personal recipe app for your phone. It installs to your iPhone home screen and works like a normal app. Your recipes stay on your phone: there's no account, no cloud, and nothing is uploaded.

---

## 1. Put it on your iPhone

An iPhone will only install a web app that comes from a secure (`https://`) address. So the app's files need to sit on a free web host first.

**The host stores only the app's code. Your recipes never go there.** They are saved inside the app on your phone.

### Easiest: Netlify Drop (free, about 2 minutes, done on a computer)
1. Go to **app.netlify.com/drop** and make a free account.
2. Drag the whole `recipe-box` folder onto the page.
3. Netlify gives you an address like `https://something-funny.netlify.app`. You can rename it in Site settings.

### Or: GitHub Pages (free)
1. Make a new GitHub repository and upload everything in this folder.
2. Open **Settings → Pages**, choose your main branch and the root folder, then save.
3. Your app will be at `https://YOUR-NAME.github.io/REPO-NAME/`.

(Cloudflare Pages works the same way. Any static host that serves HTTPS will do.)

### Then, on the iPhone
1. Open your app's address in **Safari** (it must be Safari).
2. Tap **Share** (the square with an arrow), then **Add to Home Screen**, then **Add**.
3. Always open Recipe Box from the home-screen icon from now on.

After the first launch it works offline, including reading photos and making PDFs.

## 2. Running it on a computer (optional)

You need [Node.js](https://nodejs.org) 18 or newer. In this folder, run:

```
node server.mjs
```

Then open **http://localhost:8080**.

Bonus: when the app runs from this little server, **adding a recipe from a link works on any website**. The server fetches that one page for you. It contacts only the site you asked for, and it stores and logs nothing.

## 3. Where your recipes are stored

- Recipes, photos, categories and favorites live in the app's private storage on your device (the browser's *IndexedDB*). Nothing is sent anywhere.
- The home-screen app has **its own storage**, separate from Safari's. Recipes you add while using the address in a normal Safari tab won't show up in the home-screen app, and the reverse is true too.
- **Deleting the app from your home screen deletes your recipes.** So does clearing Safari's website data. Make backups:
  - Go to **More → Backup & restore → Create backup**, then **Save backup file**. Save it to iCloud Drive or Files, or email it to yourself.
  - To restore, choose **Choose backup file**. You can add the backup to what's already there (the newer copy of each recipe wins) or replace everything.
  - The Home screen gently reminds you if you haven't backed up in a month.

## 4. Adding recipes

Tap the big **+** button.

| How | What happens |
|---|---|
| **From a website** | Paste a link. The app reads the recipe card that recipe sites build into their pages (schema.org), or falls back to the page's own headings. You get an editable form before anything is saved. Choose **Several links** to paste a whole list (see below). |
| **Snap a photo** | The big **Snap a recipe** button on Home opens the camera. While you aim, the app outlines the page it sees and tells you live if you're **tilted** (hold the phone flat, straight above the page), if it's **too dark**, **blurry** or **moving**. The outline turns green when it's good to shoot. Then you check the crop (drag the corners if needed) and the app reads it **on your phone**: it finds the white page against the table, flattens it (a page shot at a slant is a trapezoid, so it's pulled back into a rectangle and bent lines are straightened), evens out uneven light and shadows, enlarges and sharpens the text, then reads it in English. |
| **From photos or a PDF** | The same, using pictures from your camera roll or a PDF. A PDF that has real text is read directly, with no scanning needed. Scanned PDFs are read with OCR. For a PDF of many recipes, choose **One recipe per page** and review them one by one. |
| **Type it in** | A plain form. |

**How a printed recipe page is sorted.** The title is the biggest text at the top. The **Ingredients**, **Instructions** and **Notes** headings split the page: one ingredient per bullet, one step per number, and Notes (plus the introduction) go in the notes. **Servings/Serves** and **Author** are picked up. The page clutter a browser adds when printing is thrown away: the header line with the recipe and site name, the date and time, the web address along the bottom, "Page 1 of 2", and star ratings like "5 from 3 votes". The web address is kept as the recipe's source.

**Recipes over two pages.** If a page says "Page 1 of 2", the app asks you to photograph page 2 and joins the text onto the same recipe, in page order. Page 1 isn't read again.

**Checking it.** You get the recipe form with the photo pinned at the top. If lines landed in the wrong place, **Sort them line by line** lets you relabel each line (Title, Ingredient, Step, Note, Skip). The photo always stays with the recipe: tap **Original** to see it full-screen. Both the flattened page and the untouched photo are kept.

### Reading photos and PDFs with Claude (optional, paid)

Out of the box, photos are read for free on your phone. If you add a Claude API key (**More → Reading photos & PDFs**), photos and PDFs are read by Claude instead. Claude is much better with two-column pages, fractions like ½, bold print-outs, tip boxes and handwriting. Links, pasted text and typing never use Claude.

- **Which model.** Claude Sonnet 5.5 reads every photo. If what it read has problems a stronger reader could fix (words it couldn't read, a lost ½, columns run together, a tip box among the steps), Claude Opus 5.5 reads it again and the better reading is kept. You can choose **Always Opus** or **Off** instead.
- **What it costs.** About 5–9¢ a recipe on Sonnet, more when Opus double-checks. $10 of credit is roughly 100–150 recipes. The settings page shows what this device has spent this month. Set a monthly limit at console.anthropic.com (Settings → Limits).
- **The model reads; the app checks.** Claude only copies the page word for word. The app's own code splits each ingredient into amount / unit / item / preparation / note, and checks the result:
  - **ok**: nothing looked wrong.
  - **needs review**: the lines to check are listed at the top of the form.
  - **incomplete**: "Page 1 of 2", "recipe continues" or a step cut off mid-sentence. It is never saved as a finished recipe. You're asked to photograph the missing page, or it's kept as a draft on the Importing list.
- **As printed.** Every recipe read by Claude keeps the exact wording from the page, under **As printed** on the recipe.
- **Many photos at once.** Pick several photos and choose **Separate recipes**. Three are read at a time. Clean ones are saved straight to your box, and the rest wait on the Importing list. The same photo added twice is skipped.
- **The key** stays in this browser on this device only. It isn't synced or put in backups, and it's only sent to Anthropic. Add it separately on each device. If Claude can't be reached, or the key or credit runs out, the free reader takes over.
- **Golden tests** for the ingredient splitter and the checks: `node --test tests/golden.test.mjs`. The output contract is `schema/recipe-reading.schema.json` (JSON Schema 2020-12).

### Many links at once

**+ → From a website → Several links.** Paste as many links as you like, one per line or separated by commas or spaces. Choose a category for the whole batch, or let the app guess for each. The links are read one at a time, and a live list shows each one as **Waiting**, **Imported**, **Needs review** or **Failed**:

- **Imported:** a complete recipe was found and saved. Change its category right on the list.
- **Needs review:** something was found but it's incomplete. Tap **Review** and **Save & next** walks you through each one.
- **Failed:** nothing could be read. It stays on the list, with the reason, until you fix or remove it. **Fix** lets you paste the page (Recipe Grabber) or the recipe text, try again, or type it in.

The list is kept on your device, so closing the app halfway through loses nothing.

### On a computer: the Add recipes workspace

On a screen at least 1000 px wide, the app gets a sidebar. Click **Add recipes** to open a workspace for entering a lot quickly:

- **Left:** paste links or a recipe's text, or drop photos, PDFs or **a whole folder** anywhere on the page. Each photo becomes a recipe, and so does each PDF page. Use **Join with next** in the queue when two pages are one recipe.
- **Middle:** the queue, with live status.
- **Right:** an editable preview of the selected recipe, with its photo beside it.

Keyboard: **Enter** in the title or any one-line box saves and moves to the next recipe. **⌘/Ctrl+Enter** saves from anywhere. **Tab** moves through the fields. **Alt+1…9** picks the category and **Alt+Shift+1…9** the subcategory. **Alt+↑/↓** moves through the queue. Press **?** to see them all. (Alt is ⌥ Option on a Mac.)

### When a website won't let the app read it

Browsers don't let one website read another website's pages unless that site allows it, and most recipe sites don't. The app doesn't try to get around that. Instead:

1. **The print version, automatically.** If the app can read the page, it looks for the recipe's print page (most food blogs have one, e.g. `pamelasalzman.com/wprm_print/easy-super-green-soup-recipe`) and reads that: it's just the recipe, with no ads or story.
2. **If the site blocks the app**, it says so: *"This site blocked us. Try the print version, or copy and paste the recipe text."* **Open the print version** opens that page in Safari. Select all, copy, come back and paste.
3. **Paste recipe text.** The big box on the **From a website** screen. Paste text from anywhere (a print page, an email, a post). It's sorted with the same Ingredients / Instructions / Notes reader as photos.
4. **Share from Safari.** iPhone doesn't let web apps appear in the Share menu (only App Store apps can), so the closest thing is a one-time Shortcut, **Send to Recipe Box**: set it up from **More → Share from Safari**. On a recipe page tap **Share → Send to Recipe Box**, then **Paste** in the app. (On Android, the installed app shows up in the Share menu directly.)
5. **Save as PDF.** In Safari, Share → **Print** → save the PDF to Files, then **+ → From photos or a PDF**. It's read with the same reader.

The **Recipe Grabber** bookmark (More → Recipe Grabber) still works too.

**Which to use for which site**

- **Food blogs** (most have a Print or Jump to Recipe button): paste the link. If it's blocked, tap **Open the print version** and copy and paste from there.
- **Big recipe sites and magazines** (NYT Cooking, Bon Appétit, Serious Eats, Allrecipes): these nearly always block apps. Use **Send to Recipe Box** from the Share menu, or the Recipe Grabber. Both keep the photo, times and servings.
- **Paywalled sites:** sign in in Safari first, then use the shortcut or copy the text.
- **Emails, Facebook or Instagram posts, notes:** copy the text and use **Paste recipe text**.
- **Pages that won't let you select text:** save as a PDF and import it, or take a screenshot and import it as a photo.
- **Printed pages and cookbooks:** snap a photo.

## 5. Everyday use

- **Sections:** Soup, Salads, Vegetables, Beans, Tofu, Pasta, Burgers, Meat, Fish, Sauces, and **Unsorted**. Vegetables is any vegetable-centred dish, main or side. Meat, Fish and Tofu are filed by what the dish is built around. Unsorted is permanent: anything without a clear home waits there, so no recipe is ever homeless. Add, rename, recolor, reorder or delete sections in **More → Sections & subcategories**.
- **Switching an older box to these sections:** Home shows a banner, or go to **More → Switch to the new sections**. The app first makes a full backup and checks it by reading it back. The backup is kept in the app, with a **Save a copy to Files** button, and can be restored in one tap from **More → Backup & restore**. Then each recipe moves: clear cases go straight across (Soups → Soup, Mains › Pasta → Pasta, Sides › Vegetables → Vegetables), and the rest go to Unsorted. The screen shows the recipe count before and after, and every recipe with where it went. No recipe is deleted or changed in any other way. Do it on one device; the others get it through sync.
- **Sort with Claude** (**More → Sort recipes with Claude**, needs the Claude key from Reading photos): Claude Sonnet 5.5 reads each recipe's title, ingredients and method, and files it under the section it's built around. The cost for your whole collection is shown before anything runs (roughly 15–30¢ per 100 recipes). Anything Claude isn't sure of goes to Unsorted, with its best guess as a one-tap button. A clear second section is noted as "also fits". Afterwards, **What went where** lists every recipe by section: change any with the menu on its row, or tick several and move them together. **Undo Claude's sort** puts everything back.
- **Subcategories:** tap **Edit** next to the chips on any category page to add, rename, reorder or delete them. Deleting one asks where its recipes should go. You can also make a new subcategory while saving a recipe.
- **Cuisines** (Italian, Mexican, Thai, Indian, Greek, Japanese, Chinese, French, Middle Eastern, American, Korean, Vietnamese, Spanish, Moroccan) are separate from categories, so a recipe can be **Soups** and **Mexican**. Tap a cuisine on Home to see everything from it, with favorites first; the chips at the top narrow it to one category (only the Mexican soups). A category page has cuisine chips too (only the Italian mains). Add, rename, reorder or delete cuisines in **More → Cuisines**. A recipe with no cuisine is fine.
- **Cuisine suggestions:** when you import a recipe, the app guesses a cuisine from the title and ingredients, but only when it's clear (pozole → Mexican; lentil soup → no guess). On the review screen the guess is pre-picked and labelled **Suggested**; tap another cuisine or **None** to change it. Recipes saved without review keep the guess only as a suggestion. It's never set until you tap.
- **Tag many at once:** **More → Cuisines → Tag recipes without a cuisine** lists every untagged recipe. Tap the suggestion (e.g. **Mexican?**) to use it, choose one from the list, or tick several and set them together. **Review and use all suggestions** shows the whole list before it changes anything.
- **Tags** like *vegetarian*, *quick* or *holiday* can go on any recipe. Tap a tag to see everything with it.
- **Favorites:** tap the heart. Favorites float to the top of every list, get a heart badge, and have their own tab.
- **Most cooked:** the app counts how often you open each recipe. Opening the same one again within 2 minutes doesn't count twice. The Favorites tab has a separate **Most cooked** list. Tap its heart to make one a favorite, or **×** to take an accidental one off the list.
- **Search** looks through titles, ingredients, tags, cuisines and categories ("thai", "mexican soup").
- **Cook mode:** tap **Start cooking**. You get big text, the screen stays on, and you can tick off ingredients and steps as you go. The **–/+** next to Ingredients scales the amounts.

### This Week's Recipes

A folder for what you're planning to cook this week. It's on Home (and in the sidebar on a computer).

- Tap **For this week** on any recipe card, or **Add to This Week's Recipes** on a recipe, to add it. Tap again to take it off. A green button means it's already in this week's folder. On a phone the card button just says **Week**.
- Recipes in the folder stay in their own categories. The folder is just a mark on them.
- **It empties at the start of every Saturday, Pacific time.** There's no timer: when you open the app, or come back to it, it checks whether a Saturday has passed. Before clearing, it saves the list to your cooking history and shows a note: "This Week's Recipes was cleared for the new week." **See last week** shows that list, with **Add all back** or a heart and week button on each recipe.
- Every week a recipe spends in the folder counts like two opens towards **Most cooked**, so what you really plan and cook rises over time.

## 6. Printing and PDFs

- **Print one recipe:** tap the printer icon at the top of any recipe, or the **Print** button under it. The iPhone share sheet opens. Choose **Print** to use AirPrint, or **Save to Files**. The page is clean: no buttons or photos, and it shrinks to fit one page if it can. The quick print leaves out photos, so it's fast: the app starts making the PDF while you read the recipe, and it's usually ready before you tap. If it isn't, a progress bar shows what it's doing. In the rare case iPhone needs one more tap, you get a **Print or save** button.
- **Print several:** tap **Select**, pick recipes, then tap the printer icon on the selection bar. A progress bar counts the recipes (“Laying out recipe 7 of 20…”), and **Stop** cancels.
- **PDF options** (in a recipe's ⋯ menu): paper size, photo and file name.
- **Any mix of recipes:** tap **Select** on any list and tick recipes. Your picks stay ticked while you move between categories and search. Then tap **Cookbook**.
- **One tap:** go to **More → Make a cookbook** for a category, a subcategory, a cuisine, your favorites or everything. A cuisine page also has its own **Print** button.
- Cookbooks get a cover you title yourself, a table of contents with page numbers, and recipes grouped by category. Optional divider pages start each category.
- The layout uses a serif font on white paper with wide margins and ingredients beside the steps. Photos are off unless you turn them on (off is faster and saves ink); when on, they're shrunk for print. The app remembers your choice. Letter or A4.
- On iPhone, tap **Share, save or print**, then **Print** or **Save to Files**.

## 7. Sync between your phone and computer

Sync keeps the whole collection the same on every device:
- recipes, photos, categories and subcategories;
- favorites, Most cooked counts and cooking history;
- This Week's Recipes.

It uses **your own free Firebase project**, a Google service. Firebase is the only outside service involved.

- **Offline first.** Each device keeps its full copy, so the app works with no connection and never waits on the network. Changes are queued and go across when there's a connection. The chip on Home says **Synced**, or **Offline · 3 to send**.
- **Conflicts:** the most recent change wins, recipe by recipe. A delete never erases a recipe from the database. If the recipe is edited on another device after the delete, it comes back.
- **Sign-in:** a private **sync key**, such as `7Q4KM-…`, entered once per device. There's no email address and no verification. Anyone with the key can see and change your recipes, so keep it in Notes or a password manager.
- **Photos** are compressed before upload, to at most 1600 px. A typical photo is 150–350 KB. Your device keeps its full-size copy.
- **Open counts** are kept per device and added together, so two devices never overwrite each other's counts.

### Setting it up

**Part 1: make your free database (about 10 minutes, on a computer)**

1. Go to **console.firebase.google.com** and sign in with your Google account.
2. Click **Create a project**. Name it `recipe-box`. When it asks about Google Analytics, switch it **off**. Click **Create project**, then **Continue**.
3. In the menu on the left, click **Firestore Database** (if you don't see it, click **Build** first). Click **Create database**, then **Next**, choose **Start in production mode**, and click **Create**.
4. Click the **Rules** tab. Delete everything in the box, paste in the rules below, and click **Publish**.
5. In the menu on the left, click **Authentication**, then **Get started**. Click **Email/Password**, turn on the top switch, and click **Save**.
6. Click the gear ⚙ at the top left, then **Project settings**. Scroll down and click the **</>** button. Type `Recipe Box` and click **Register app**.
7. You'll see some code that starts with `const firebaseConfig = {`. Copy that block into `js/firebase-config.js` (or send it to whoever looks after your copy of the app) and publish the update.

The rules for step 4:

```
rules_version = '2';
// Recipe Box: each sync key's data lives under users/{its id} and only that key can read or write it.
// An older copy of a recipe (or of the category list) can never overwrite a newer one.
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/{coll}/{docId} {
      allow read: if request.auth != null && request.auth.uid == uid;
      allow create: if request.auth != null && request.auth.uid == uid
        && coll in ['recipes', 'images', 'meta', 'opens', 'history'];
      allow update: if request.auth != null && request.auth.uid == uid
        && (!('_mtime' in resource.data) || request.resource.data._mtime >= resource.data._mtime);
      // only unused photos are ever removed; recipes are never hard-deleted
      allow delete: if request.auth != null && request.auth.uid == uid && coll == 'images';
    }
  }
}
```

**Part 2: turn sync on**

1. On your iPhone, open Recipe Box **from your home screen**. Go to **More → Sync between devices → Start syncing from this device**. Copy the sync key it shows into Notes.
2. On your computer, open the app, go to **More → Sync between devices**, type the key, and click **Connect this device**.

That's it. Any other device joins the same way, with the same key.

### Free plan (Spark) limits, and when you'd reach them

| Limit (per project) | What it means for you |
|---|---|
| **1 GiB stored** | A recipe is about 3–5 KB, and a photo about 150–350 KB. A scanned recipe keeps 2 photos (the crop and the original). That's roughly **2,000 scanned recipes, or 4,000+ from websites**. Storage is the limit you'd meet first. |
| **50,000 reads a day** | Connecting a new device reads each recipe and photo once: a 1,000-recipe box is about 2,500 reads. Everyday use is a few dozen to a few hundred. |
| **20,000 writes a day** | Each save is one write, plus one per new photo. Even a big import day of 500 recipes stays far below this. |
| **10 GiB downloads a month** | Bringing a 1,000-recipe box to a new phone is about 300 MB. |

Nothing needs a credit card. If a limit were ever reached, sync pauses until the next day (or month) and the app keeps working offline.

## 8. Privacy, in one paragraph

No analytics. No fonts or scripts from other websites: every library, font and the OCR engine with its English language data is inside this folder. Photos and PDFs are read on your device, unless you add a Claude API key: then they're sent to Anthropic to be read (and nothing else is). **With sync off**, nothing leaves the device except when you add a recipe from a link. Then the app contacts **only that website**, and possibly that site's image address for the photo. **With sync on**, your collection is also stored in your own Firebase project (Google Cloud), readable only with your sync key. The JSON backup (More → Backup & restore) still gives you your own complete copy at any time. It includes recipes, photos, categories, cooking history and open counts.

## 9. Good to know

- **Updates:** after you upload a new version to your host, open the app twice. The first launch fetches the update in the background and the second one uses it.
- **Keep-screen-on** in cook mode needs iOS 16.4 or newer. Older iOS versions had a bug in home-screen apps that Apple fixed in iOS 18.4. If the badge says the screen may dim, set **Settings → Display & Brightness → Auto-Lock** to a longer time while you cook.
- **OCR** reads printed English well. Handwriting and fancy script fonts come through poorly, so plan to fix those by hand.
- **Photos:** best when shot from straight above in even light, with the whole page in the frame. Pages shot at a slant, curled at the corners, or half in shadow are corrected, but a very blurry photo can't be: the app warns you before the shot, and marks a fair read with "Some words may be off".

## What's in this folder

```
index.html, manifest.webmanifest, sw.js   the app shell, install info, offline support
css/  js/                                 the app itself (no build step)
fonts/                                    Fraunces, Figtree, Source Serif 4 (Open Font License)
icons/                                    home-screen icons
vendor/                                   Preact + htm, Tesseract.js (OCR), pdf.js, pdf-lib (all open source)
server.mjs                                optional local server for your computer
firestore.rules                           security rules to paste into Firebase (sync)
js/firebase-config.js                     your Firebase project's settings (sync is off until filled in)
```
