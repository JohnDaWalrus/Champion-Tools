# Branding: tab name and tab icon

Edit the files in this folder on GitHub. The site rebuilds by itself in a few minutes after you commit.

## Change the name
Open `site.json`, click the pencil, and change the text inside the quotes:
- `tabTitle` is the name on the browser tab.
- `appName` is the name when the site is installed as an app.
- `homeScreenName` is the short name under the icon on a phone home screen (keep it short, about 12 letters).
- `themeColor` is the colour of the browser bar on phones (a hex colour like `#6e62a8`).

Keep the quotes and commas exactly where they are.

## Change the icon
Upload a square image named **`icon.png`** into this folder (Add file → Upload files). 512×512 or bigger works best.
- If `icon.png` is here, it's used.
- Otherwise `icon.svg` is used.
- Delete `icon.png` to go back to the original icon.

Browsers cache tab icons, so after the rebuild you may need to close the tab and reopen it.
