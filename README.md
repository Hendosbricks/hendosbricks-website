# Hendos Bricklaying website and admin

- `public/` is the website, plus `public/admin/` (the private quotes and invoices area) and `public/view/` (the page customers open to see a quote or invoice).
- `netlify/functions/` is the server code: `api.mjs` runs the admin area; `submission-created.mjs` copies each website quote request into the admin enquiries list.
- Data (enquiries, quotes, invoices, settings) is stored in Netlify Blobs on the hendosbricks Netlify site. Nothing is stored in this repository.

## First-time setup
1. In Netlify, add an environment variable named `HENDOS_SETUP_KEY` with a private word only you know, then redeploy.
2. Open https://hendosbricks.au/admin/ (or https://hendosbricks.netlify.app/admin/), enter that word and choose a password.
3. Fill in Settings, including how customers pay.

## Changing the website
Edit the files in `public/` and commit. Netlify publishes each commit to the main branch automatically (about 15 Netlify credits per publish).

## Tests
`npm install` then `node test/api.test.mjs`.

## Updates
- 29 Dec 2026: connected to Netlify; setup key added.
- 29 Dec 2026: GitHub linked to Netlify login.
