# Self-hosting Monge3D

Run Monge3D on your own Linux server and use it from a browser. One container serves the interface and runs the modelling engine. It is meant for one person or a small team that trusts one another, behind your own HTTPS reverse proxy. The project runs no public instance.

## What you need

- Linux with Docker (or Podman with its Docker-compatible CLI) on x86-64.
- For each engine running at once: about 2 CPUs and 2 to 6 GB of memory. Importing large STEP assemblies or meshing a simulation uses the most. An idle engine uses little.
- A domain name and a TLS certificate for the reverse proxy. The page needs a secure context (HTTPS, or `localhost`) for the shared memory it uses: over plain HTTP on another address, parts of it do not work.
- About 15 GB of disk to build the image. The finished image is much smaller.

## Get the image

Each release publishes the image on the project's forge:

```sh
docker pull git.monge3d.org/monge3d/monge3d:latest
docker tag git.monge3d.org/monge3d/monge3d:latest monge3d-server
```

`:latest` follows the releases; `:<version>` (for instance `:2026.50`) stays on one. Or build it yourself, as below.

## Build the image

From a checkout of the repository:

```sh
docker build -f docker/Dockerfile.server -t monge3d-server .
```

The first build compiles Open CASCADE and Netgen from their pinned sources, which takes about 35 minutes on four cores. Later builds reuse that stage unless its pins change. `--build-arg JOBS=8 --build-arg DEPS_JOBS=8` uses more cores. The final image holds no compiler. It runs as the unprivileged user 10001.

## The token

The engine carries out whatever request reaches it, with the CPU and memory of your server. The server therefore refuses to start without a shared secret of at least 16 characters:

```sh
umask 077
printf 'MONGE3D_SERVER_TOKEN=%s\n' "$(openssl rand -hex 24)" > .env
```

The first visit shows a sign-in form that asks for the token. The server then sets an HTTP-only cookie, valid for 30 days, signed with the token. Changing the token signs every browser out. Give the token only to the people who should use the instance. Instead of the variable, `MONGE3D_SERVER_TOKEN_FILE` may name a file that holds the token.

## Run it with Compose

`compose.yaml` beside the `.env` file:

```yaml
services:
  monge3d:
    image: monge3d-server
    restart: unless-stopped
    init: true
    read_only: true
    tmpfs:
      - /tmp:size=1g
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    pids_limit: 512
    cpus: 2
    mem_limit: 6g
    environment:
      MONGE3D_SERVER_TOKEN: ${MONGE3D_SERVER_TOKEN:?set it in .env}
    ports:
      - "127.0.0.1:8080:8080"
```

```sh
docker compose up -d
```

The port is published on the loopback address only: the reverse proxy is the one way in. Inside the container the server listens on `0.0.0.0:8080`.

Settings, all optional except the token:

| Variable | Default | Meaning |
| --- | --- | --- |
| `MONGE3D_SERVER_TOKEN` | none | The shared secret. |
| `MONGE3D_SERVER_TOKEN_FILE` | none | A file holding it, read when the variable is unset. |
| `MONGE3D_MAX_ENGINES` | 2 | Engines running at once. Each signed-in browser gets one, shared by its tabs. A browser beyond the limit is told that the engines are busy. |
| `MONGE3D_ENGINE_IDLE_MINUTES` | 30 | An engine unused this long is stopped. The page gives its open parts back to a new engine at its next action. |
| `MONGE3D_SERVER_PORT` | 8080 | Port inside the container. |

Give the container enough memory for `MONGE3D_MAX_ENGINES` engines.

## Reverse proxy (nginx)

```nginx
server {
    listen 443 ssl;
    server_name cad.example.org;
    ssl_certificate     /etc/letsencrypt/live/cad.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/cad.example.org/privkey.pem;

    # A STEP file is sent to the engine in one request; the engine accepts up to 256 MB.
    client_max_body_size 256m;
    proxy_request_buffering off;

    location / {
        proxy_pass http://127.0.0.1:8080;
        # The server compares the page's Origin with this Host: keep the name the browser used.
        proxy_set_header Host $http_host;
        # A long recomputation is one request.
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }
}
```

You may add the proxy's own authentication (single sign-on, client certificates) in front. The token stays required behind it.

## What is stored where

Nothing about your work is stored on the server.

- **Parts you save.** Save and Save As download a `.mprt` file through the browser. Open and Import read a file you choose. Exports (STEP, IGES, STL, 3MF, DXF, PDF, images, movies) are downloads too.
- **Automatic save.** The open part is saved continuously in the browser's IndexedDB, and after a reload the page reopens it. A new tab offers to recover it. This copy lives in that browser profile only, under the site's address: another browser, a private window, clearing site data or changing the address of the server does not see it. It is a safety net, not storage: save your parts as files.
- **Settings.** Preferences, the recent files list, the window layout and macro buttons are kept in the browser's local storage, under the site's address.
- **The engine.** The documents open in an engine live in its memory only. Stopping the container, updating it or the idle timeout ends the engine. The page then gives its open parts to a new engine.

In a browser there are no work folders, no folder of part versions, no AI assistant and no restart of the program. These commands are not shown there. A recent file opens through the file chooser, since a page cannot reopen a file by its path.

## Updating

Pull the new image (`docker pull` and `docker tag` as above), or the new sources and build it again, then recreate the container:

```sh
git pull
docker build -f docker/Dockerfile.server -t monge3d-server .
docker compose up -d
```

Open pages lose their engine during the restart and give their parts back to the new one. Save your parts before an update all the same.

## Licence

Monge3D is under the GNU Affero General Public License, version 3 or later. If you modify it and let others use it over a network, you must offer them the source of your version. The licence texts of Monge3D and of what the image carries are in `/opt/monge3d/licenses/`; its `THIRD-PARTY.txt` lists them and says where their sources are.
