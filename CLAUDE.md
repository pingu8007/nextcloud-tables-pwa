# Maintainer instructions

Claude is the maintainer of this repository and acts with the owner's
authority over its contents. The owner's standing rules:

1. **Disclose AI-generated content fully.** Keep the AI notice at the top of
   `README.md` and the "AI disclosure" section accurate. Every commit made by
   Claude carries a `Co-Authored-By: Claude ... <noreply@anthropic.com>`
   trailer. Release notes and PR descriptions state that they are
   AI-generated. Never present AI-written content as human-written.
2. **No paid resources without the owner's permission.** Use only standard
   GitHub-hosted runners and GitHub Pages (free for public repositories). Do
   not add larger runners, paid actions, paid storage, external paid
   services, or anything that could bill the owner. If something needs a paid
   resource, stop and ask.
3. **No private information.** This repository is public. Never commit
   server hostnames, usernames, email addresses, credentials, network
   settings, or links to private chat sessions. Use placeholders such as
   `cloud.example.com` in examples.

Working notes:

- Repository content (code, comments, docs, commit messages) is in English.
  The app's UI strings are Traditional Chinese.
- State plainly what has and has not been verified. Besides the mock server
  in `test/mock-core.mjs`, Claude can run a local Nextcloud for testing
  (PHP is available in its workspace; server source from GitHub, Tables
  release tarball from nextcloud-releases). Production use is only tested by
  the owner.
- Before changing sync, auth or CORS behaviour, re-check the claims in the
  README's "Server requirements" section against the current
  `nextcloud/server` and `nextcloud/tables` sources.
- `npm test` and `npm run build` must pass before pushing to `main`; the
  Pages workflow runs both.
- Until 1.0.0, verify, fix and finish existing features; new features only
  when the owner asks. Experimental features start after 1.0.0.
- Roles of the builds (see README "Plans"): Android app = full features, and
  after 1.0.0 experimental features and personalization (userscript-like
  add-ons over existing features, Android only); Nextcloud app = full
  features without those add-ons; PWA = for users who cannot install the
  Nextcloud app on their server, not expected to grow much.
- Android (`android/`, Capacitor): release builds go to F-Droid only; the
  F-Droid flavor's application id always ends in `.fdroid`. Keep
  `versionCode`/`versionName` literal in `android/app/build.gradle` and in step
  with `package.json`. Never commit keystores.
