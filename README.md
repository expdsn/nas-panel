# NAS Panel

NAS Panel is a self-hosted start page for services on your local network. It gives everyone a shared, tablet-style desktop for opening web apps, with a persistent Dock, folders, widgets, and an application launcher. An administrator configures the layout from the browser. The server uses Python and SQLite and runs in a single container.

## Features

- **Shared desktop** with multiple pages, folders, and a persistent Dock. Add service URLs manually and arrange items in the layout editor.
- **Application launcher** with local app search and categories generated from configured services, including those inside folders. Press **Ctrl + Space** or click the first Dock icon.
- **Desktop widgets** for the clock, calendar, and Google web search. The launcher searches your configured services.
- **Appearance settings** for wallpapers, service icon colors, custom icon URLs, and Dock magnification. Built-in Dock icons use inline SVG.
- **Shared PIN lock** that controls access to the portal. Administrator settings have a separate password.

## Deploy on a NAS

Install Docker and Docker Compose, or use your NAS's container manager with Compose support. The [Docker Hub image](https://hub.docker.com/r/zhangyang23331/nas-panel/tags) is available for Linux on AMD64 (`x86_64`) and ARM64 (`aarch64`).

Copy [compose.hub.yaml](compose.hub.yaml) to the NAS, or paste it into a Compose project in your container manager. Set `ADMIN_PASSWORD` to a new password of at least eight characters, and replace the host path in `volumes` with a writable directory on your NAS.

```yaml
services:
  nas-panel:
    image: zhangyang23331/nas-panel:2026.12.03
    container_name: nas-panel
    restart: unless-stopped
    environment:
      ADMIN_PASSWORD: "replace-with-a-strong-password"
    ports:
      - "16000:8080"
    volumes:
      - /volume3/docker/nas-panel/.data:/data
```

Run these commands from the directory containing the saved Compose file, or deploy the project in your NAS interface.

```sh
docker compose -f compose.hub.yaml pull
docker compose -f compose.hub.yaml up -d
```

On a device that can reach the NAS, open `http://NAS_IP:16000`, replacing `NAS_IP` with the NAS's LAN address. For example, if the NAS is at `192.168.1.50`, open `http://192.168.1.50:16000`. Use the Settings icon in the Dock to sign in.

The Compose file pins a published release. To run the code in this repository, including changes made after that image was published, build from source.

### Ports and configuration

The checked-in Compose files read these values from the environment or a `.env` file next to the Compose file.

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORT` | `16000` | Port published on the NAS. This is the port you use in the browser. |
| `CONTAINER_PORT` | `8080` | HTTP listener inside the container. Compose also uses it as the mapping target. |
| `ADMIN_PASSWORD` | Set before first startup | Initial administrator password. In `compose.hub.yaml`, change the value directly in the YAML. |
| `NAS_PANEL_DATA_DIR` | `./.data` | Host data directory in `compose.image.yaml`. In `compose.hub.yaml`, edit the bind mount directly. |
| `NAS_PANEL_IMAGE` | `nas-panel:2026.11.24` | Image reference used by `compose.image.yaml`. Set it to the exact tag you loaded or want to deploy. |

For example, set `PORT=18000` to move the browser URL to `http://NAS_IP:18000`. If you use a static mapping, change the left side to `18000:8080`. To change the internal port in a static Compose file, set the container's `PORT` environment variable and change the right side of the mapping to match.

The initial password is used when SQLite creates the portal database. Change an existing administrator password in **Settings → Security and Time**. For remote access to the portal, use a trusted HTTPS reverse proxy or a VPN.

## Use the portal

1. **Add a service.** Open the Dock's Settings icon, sign in, and add an item under **Desktop Layout**. Enter the service name, HTTP or HTTPS URL, and launcher category. Choose a page and optionally a folder and position.
2. **Organize the desktop.** Add pages or folders in Settings. Drag items in the layout editor or use the move controls. Use **Add to Dock** for services you want visible from every page.
3. **Open services.** Clicking a service opens it in the current tab. Use the service's context menu to open it in a new tab. The launcher lists configured services, and its **All** tab shows every service. Uncategorized apps appear under **Other**.
4. **Save changes.** Confirm changes in the item editor, then click **Save Settings** in the settings window to persist them.

### Icons and wallpapers

- **Service icons.** Paste an HTTP or HTTPS image URL, or use the automatic lookup to match a service name or hostname against [Dashboard Icons](https://github.com/homarr-labs/dashboard-icons). You can also set the icon's background color.
- **Dock icons.** Under **Dock** settings, set image URLs for the launcher, Settings, and Lock icons, or restore their built-in SVGs. Set the peak magnification to **1.0×–3.0×**. The default is **1.7×**, and **1.0×** disables magnification.
- **Wallpaper.** Choose a solid color, select an image from the wallpaper library, or add a named image URL in **Wallpaper** settings. The desktop and lock screen use the same saved wallpaper. Each client needs access to the image URL. Eligible image responses can be cached by the browser. Images that disallow cross-origin reads use the browser's normal image loading and caching behavior.

On upgrade from a release that stored uploaded images, legacy image settings may be recorded in the database's `legacy_image_config` table. Local wallpaper paths and uploaded service icons fall back to defaults, and you can assign new image URLs in Settings.

### Shared PIN lock

In **Settings → Security and Time**, explicitly enable **Change Shared PIN** and enter four to twelve digits. Once a PIN is saved, any visitor can lock the portal using the Dock's Lock icon. Click the lock screen or press a key to reveal PIN entry. A successful unlock clears the shared lock.

The current source checks shared state when a page first opens and after actions such as signing in, saving, locking, and unlocking. Other already-open tabs see those changes when they refresh. This lock governs the portal. The linked services control their own access.

## Build from source

Clone the repository and create a `.env` file in the project directory.

```sh
git clone https://github.com/expdsn/nas-panel.git
cd nas-panel
```

```dotenv
ADMIN_PASSWORD=replace-with-a-strong-password
PORT=16000
```

```sh
docker compose up -d --build
```

Open `http://localhost:16000` locally, or use the host's LAN IP from another device. This Compose setup stores SQLite in the `portal-data` named volume.

You can also run the server directly with Python 3.9 or later. This example matches the Compose host port and stores the database in the project's `data` directory.

```sh
ADMIN_PASSWORD=replace-with-a-strong-password PORT=16000 python3 server.py
```

### Deploy an image offline

On an internet-connected machine, pull the image for the NAS's architecture and save it as a tar archive. Replace `linux/amd64` with `linux/arm64` for ARM64.

```sh
docker pull --platform linux/amd64 zhangyang23331/nas-panel:2026.12.03
docker save -o nas-panel.tar zhangyang23331/nas-panel:2026.12.03
```

Transfer the archive and `compose.hub.yaml` to the NAS. Configure the password and host data path, then load and start the image.

```sh
docker load -i nas-panel.tar
docker compose -f compose.hub.yaml up -d --pull never
```

## Back up and upgrade

The portal state is stored in `portal.db`. The Docker Hub Compose file bind-mounts the NAS directory to `/data`, and the source Compose file mounts a named volume at the same location. For a filesystem backup, stop the container first and copy the data directory or back up the named volume. Keep the backup private because it contains portal configuration and credential hashes.

To upgrade the Docker Hub deployment, back up the database, update the image tag, and run `pull` and `up -d` again using the same Compose project and data mount. To upgrade a source deployment, update the checkout and rerun `docker compose up -d --build`. Using `docker compose down -v` removes the source deployment's named data volume.

If you migrate from the named volume to a NAS bind mount, stop the original container and copy its database into the new data directory before the first startup. Keep the original volume until you have confirmed that the new container shows the existing layout.

## Troubleshooting

```sh
docker compose -f compose.hub.yaml ps
docker compose -f compose.hub.yaml logs --tail=100 nas-panel
```

| Symptom | Check |
| --- | --- |
| Browser cannot connect | Confirm that the container is running, the NAS publishes the expected host port, and the client can reach that port. Keep the Compose mapping target aligned with the app's internal listener. |
| `sqlite3.OperationalError: unable to open database file` | Check that the bind mount points to the intended NAS directory and supports ownership and permission changes. The published image prepares `/data` before dropping privileges. |
| Password in Compose has no effect | A database already exists. The configured initial password applies only when the portal is created. |
| Docker Hub pull times out | Check NAS connectivity to Docker Hub or use the offline image procedure. |
| Image shows a platform mismatch | Use the tag for the correct architecture, or re-export an offline archive with the NAS platform selected. |
| An icon or wallpaper fails to load | Open its direct URL from the client device and check that it returns an image and is accessible from the portal's HTTP or HTTPS context. |

## Publish an image

The repository includes a manually triggered **Publish to Docker Hub** GitHub Actions workflow. Configure the repository variables `DOCKERHUB_IMAGE` and `DOCKERHUB_USERNAME`, and add a push-capable `DOCKERHUB_TOKEN` secret. Run the workflow with a version tag to publish Linux AMD64 and ARM64 images.

You can also publish locally using Docker Buildx.

```sh
docker login
docker buildx build --platform linux/amd64,linux/arm64 \
  -t YOUR_NAMESPACE/nas-panel:YOUR_VERSION --push .
```
