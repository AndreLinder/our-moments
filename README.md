# Our Moments — Cloudflare Workers

This branch contains a Cloudflare Workers version of the gallery.
The original Render/Flask implementation remains unchanged on the `Cloud` branch.

## Cloudflare deployment

1. In Cloudflare, create a Worker and connect this repository.
2. Select the `Cloudflare` branch.
3. Use the repository root as the project root. Wrangler configuration is in `wrangler.jsonc`.
4. Add a Worker secret named `YANDEX_PUBLIC_KEY` with this value:
   `https://disk.yandex.ru/d/9PhebuXmim0MXQ`
5. Deploy the Worker.

The static gallery files are served as Worker Static Assets. The Worker handles
`/api/health`, `/api/photos`, and `/media`, including byte-range requests
required for video playback and seeking.

## Local development

Install Node.js, then run:

```bash
npx wrangler dev
```

For local testing, create an untracked `.dev.vars` file:

```dotenv
YANDEX_PUBLIC_KEY=https://disk.yandex.ru/d/9PhebuXmim0MXQ
```

Never commit `.dev.vars` or expose the secret in client-side code.
