# Family Tree

A self-hosted family-tree editor for exploring, editing, importing and sharing GEDCOM family histories. It includes a canvas-based tree view, person and family editing, photos, GEDCOM import/export, and privacy-controlled public share links.

## Quick start with Docker

1. Copy `.env.example` to `.env` and adjust the settings if needed.
2. Start the app, using the published image:

   ```sh
   docker compose pull
   docker compose up -d
   ```

   To build from source instead, run `docker compose up -d --build`.

3. Open <http://localhost:3000>. The Compose port is bound to `127.0.0.1` by default; use the supplied Caddy example to expose it behind your authenticated reverse proxy.

The first start imports the bundled fictional `Sample Family Tree.ged` from `/app/seed` only when the database has no tree. It creates a tree named `Sample Family Tree` by default. Existing data is left in place on subsequent starts.

To start with your own tree instead, either import a `.ged` file from Settings → Data & backups (Full overwrite replaces the sample), or put your file in a folder, mount it at `/app/seed`, and set `SEED_FILE` and `SEED_TREE_NAME` to its name. Real family data is git-ignored under `data/seed/` so it is never committed by accident.

## Releases

Pushing a tag such as `v1.0.0` builds the Docker image in GitHub Actions and publishes it to the GitHub Container Registry as `ghcr.io/pekempy/family-tree` for `linux/amd64` and `linux/arm64`. Each release is tagged with its version (`1.0.0`, `1.0`, `1`) and `latest`.

## Local development

Use Node.js 22 or newer and install dependencies with `npm ci`. Start both the API and Vite development server with:

```sh
npm run dev
```

The API listens on port `3001`; Vite serves the client on port `5273` and proxies `/api` requests to the API. Run `npm run build` to create the production SPA in `dist/web` and server bundle in `dist/server/index.js`.

## Data, backups and GEDCOM

The Docker volume `family-tree-data` is mounted at `/data`. It contains:

- `family-tree.sqlite` — the SQLite database.
- `uploads/` — uploaded person photos and media.
- `backups/` — automatic backups made before a full GEDCOM overwrite, plus stored backups.

Keep this volume persistent. Back it up regularly, and include both the database and `uploads/`; a database-only backup does not preserve uploaded media. Stop the container or use a consistent SQLite backup method before copying the database. You can use a host directory instead of the named volume by changing the Compose mount to `./data:/data`.

GEDCOM import is available for an existing tree in two modes:

- **Full overwrite** replaces the tree data and writes an automatic backup first.
- **Smart merge** matches records by GEDCOM XREF, then by name and birth year. It does not modify uploaded photos.

Export downloads the selected tree as a `.ged` file.

## Sharing and privacy

Create a share link for read-only access to a tree, and choose whether to redact living people, hide birth dates, notes, places or photos. A person with no death information and a known birth year less than 100 years ago is shown as **Living** when living-person redaction is enabled. Where a birth year is unknown, family dates are used to estimate age; people who cannot be established as deceased are treated conservatively.

Share links are public to anyone who has the token. Treat them like credentials and revoke links that are no longer needed. Public share routes return only the selected tree's data and apply the share's privacy settings on the server.

## Authentication and reverse proxy

The app has no in-app login. Put the admin UI and API behind Caddy with Authentik forward-auth; `Caddyfile.example` shows the routing and trusted audit-header setup. It requires the public share page (`/share/*`) and API (`/api/share/*`) to bypass authentication. `/api/health` is also unauthenticated for health checks and returns only service status. The example strips client-provided `Remote-User` and `Remote-Email` on bypassed routes, and only forwards those headers from Authentik on authenticated requests.

Caddy and the `family-tree` service must share a Docker network. The default Compose port is loopback-only; for a shared Caddy network, remove the `ports` mapping and attach the service to that external network as shown in the Compose comments. Set the hostname and Authentik service address in `Caddyfile.example` for your deployment.

## Environment variables

Compose supplies these defaults; edit `.env` to override them. `DATA_DIR` is the container path mounted to persistent storage.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Container listener and host-published port. |
| `DATA_DIR` | `/data` | Directory for the SQLite database, uploads and backups. |
| `SEED_FILE` | `Sample Family Tree.ged` | GEDCOM file in the seed folder imported on first start. |
| `SEED_TREE_NAME` | `Sample Family Tree` | Name assigned to the seeded tree on first-start import. |
| `MAX_UPLOAD_MB` | `25` | Maximum uploaded media size in MiB. |
| `MAX_GEDCOM_MB` | `100` | Maximum GEDCOM import size in MiB. |
| `USER_HEADER` | `remote-user` | Request header name used for audit attribution. Set by the trusted proxy. |
| `EMAIL_HEADER` | `remote-email` | Request header name used for audit attribution. Set by the trusted proxy. |

## Phones and tablets

The interface is built to be used on a phone. The tree opens at a readable zoom, and drag, pinch, fling and double-tap work as expected. Tapping a person shows a compact card with a button for the full record. View options and Settings open as bottom sheets, branch colours collapse into a small "Lines" chip, and controls are sized for fingers. The app can be added to a home screen as an installable web app.

## Performance

The tree view uses a custom canvas renderer with viewport culling and level-of-detail rendering to keep large trees responsive. It has been tested with trees containing 5,000+ people. Profile photos appear on the tree at every zoom level where a card is legible (small face dots further out, large portraits up close); they load a few at a time, nearest the top of the view first.

## Focus view

Focus mode shows an hourglass around one person. The View panel controls it:

- **Colour branches** (on by default) gives each of the four grandparent lines its own colour, and each child's line of descent its own colour. Cards, connectors and the far-zoom blocks all follow the colour, and a legend lists the lines; click an entry to jump to it. It also applies to the Vertical and Horizontal charts.
- **Condensed** (on by default) folds distant branches into small `+N` badges. Choose how many generations of ancestors and descendants to show before folding, whether opening a badge reveals one generation or the whole branch, and tight or roomy spacing. Click a badge to open that branch; "Fold again" closes everything you opened. Turn Condensed off to draw every generation up to the depth sliders.

## Appearance

Settings → Appearance sets the theme (light, dark or match device) and the typeface (Heirloom, Classic, Modern, Editorial or System). Fonts are bundled with the app, so nothing is fetched from a CDN. Choices are stored per browser.

## Project layout

- `src/` — React client, UI and tree renderer.
- `server/` — Fastify API, database access and GEDCOM services.
- `shared/` — shared TypeScript types and date utilities.
- `data/seed/` — bundled first-start GEDCOM seed (a fictional sample tree).
- `tests/` — Vitest tests.

## License

Released under the GNU General Public License v3.0. See [LICENSE](LICENSE).
