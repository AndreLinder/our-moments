# OUR MOMENTS — starter

A lightweight static photo album made with plain HTML, CSS and JavaScript.

## Run locally

Open `index.html` in a browser. No build step or package installation is required.

For a local development server, use VS Code Live Server or run:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Add your own photos

1. Put image files into `photos/`, for example `photos/2026/`.
2. Open `script.js`.
3. Add an entry to the `photos` array:

```js
{
  src: "photos/2026/photo-005.jpg",
  date: "JUNE 2026",
  location: "MOSCOW",
  title: "A summer evening"
}
```

4. Commit and push to GitHub. Render will publish the changes automatically.

The initial images are remote demo photos from Unsplash. Replace them with your own files before publishing the gift.

## Deploy to Render

1. Push this folder to a GitHub repository.
2. In Render, choose **New → Static Site**.
3. Connect the repository.
4. Set **Build Command** to empty / none.
5. Set **Publish Directory** to `.`.
6. Deploy.

No server, database, environment variables or build command are needed.

## Important notes

- This is a public site. Anyone with its URL can view the photos.
- Do not commit photos you do not want publicly accessible.
- Keep image files reasonably sized (recommended: JPEG/WebP, around 2000–3000 px on the long edge).
- For Live Photos, the next iteration can add paired still-image + MP4 support.
- A custom domain can be connected in Render later. Use that permanent URL for the printed QR code.
