# MARZ GenAI Studio on Vercel (R&D prototype, M1)

Same platform page as the claude.ai version, running on Vercel with MARZ's own API keys.
Artists sign in with a MARZ login (no Claude account). It runs without anyone's computer on.

## What works in this version
- Sign-in with per-person logins (admin and artist roles), 14-day sessions, lockout after 8 bad tries
- All platform data (tasks, prompt history, workflows on/off, backends switch, notes, QC reports, settings)
- Claude chat, prompt check, Describe, QC analysis, reports, billed to the MARZ Claude API key
  (Haiku for quick jobs, Sonnet by default, Fable only for admin "deep" calls)
- Server admin page (/admin): people, API keys (encrypted, write-only), Claude spend per person

## Not yet (next milestone, M2)
- Generation through the Magnific / Higgsfield / fal APIs (the studio says "not connected" until then)
- Frame.io, Slack and Google Sheets through their APIs (use the hot links meanwhile)
- Importing the data from the claude.ai version

## Deploy (about 15 minutes)
1. Create a free account at vercel.com (Hobby: personal R&D only).
2. Put this folder on GitHub (private repo) and in Vercel choose Add New > Project > Import it.
   Or, without GitHub: install Node.js, open a terminal in this folder, run `npx vercel` and follow the prompts.
3. Database: in Vercel > Storage > Upstash for Redis > Create (free) > connect to this project.
   Media (later): a Google Cloud Storage bucket, connected with GOOGLE_SERVICE_ACCOUNT_JSON.
   Optional alternative database (Google Firestore), only if DB_BACKEND=firestore is also set:
   a. console.cloud.google.com > pick or create a project (billing account required; set a budget alert).
   b. Search "Firestore" > Create database > Native mode > location us-east1 (or nearest) > Create.
   c. IAM & Admin > Service Accounts > Create service account "marz-platform".
      Give it the role "Cloud Datastore User". Done.
   d. Open it > Keys > Add key > Create new key > JSON. A .json file downloads.
   e. In Vercel > Settings > Environment Variables add GOOGLE_SERVICE_ACCOUNT_JSON and paste the
      whole contents of that file as the value. Then delete the downloaded file from your computer.
   (Upstash Redis still works as a fallback if GOOGLE_SERVICE_ACCOUNT_JSON is not set.)
4. Settings > Environment Variables, add:
   - SESSION_SECRET : 40+ random characters
   - MASTER_KEY     : 40+ different random characters (encrypts the API keys; never change it after keys are saved)
   - ADMIN_EMAIL    : your email
   - ADMIN_PASSWORD : a strong password for your first sign-in
5. Deployments > Redeploy. Open the site, sign in with ADMIN_EMAIL / ADMIN_PASSWORD.
6. Press "Server admin" (bottom right) > paste the Claude API key > Save. Add people there.
7. Set a monthly spend limit on the Claude API key in platform.claude.com.

## Security notes
- Keys live encrypted in storage (AES-256-GCM with MASTER_KEY) and are never sent to the browser.
- Requests from other sites are refused; cookies are HttpOnly, Secure, SameSite=Lax.
- Only admins can change access and settings; artists can only write their own data and shared work records.

## Sign in with Google (optional)
1. Google Cloud console (project genaistudio) > APIs & Services > OAuth consent screen: External, app name "MARZ GenAI Studio", your email; add yourself as a test user (or publish).
2. APIs & Services > Credentials > Create credentials > OAuth client ID > Web application.
   Authorized redirect URI: https://YOUR-SITE.vercel.app/api/google
3. In Vercel add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Sensitive), linked to genaistudio, then redeploy.
Only emails added in Server admin > People (plus ADMIN_EMAIL) can get in. A password is optional for them.
