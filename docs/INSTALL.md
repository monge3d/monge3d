# Installing Monge3D

A version of Monge3D is the year and the ISO week of its release, `2026.50` for instance, and `2026.50.1` for a fix released in the same week. There is at most one release a week. Every release is on the forge: <https://git.monge3d.org/monge3d/monge3d/releases>.

## Windows

Windows 10 or 11, x64. Download `monge3d-<version>-setup-x64.exe` from the latest release and run it. It installs for the current user without administrator rights; run as administrator with `/ALLUSERS`, it installs for every user. The installer is not signed yet, so Windows warns before it runs: choose "More info", then "Run anyway". A new version installs over the previous one and keeps your settings.

## Debian and Ubuntu

Debian 12 and 13, Ubuntu 24.04 and later, x86-64. Add the project's apt repository once, then Monge3D updates with the rest of the system:

```sh
sudo curl https://git.monge3d.org/api/packages/monge3d/debian/repository.key -o /etc/apt/keyrings/monge3d.asc
echo "deb [signed-by=/etc/apt/keyrings/monge3d.asc] https://git.monge3d.org/api/packages/monge3d/debian stable main" | sudo tee /etc/apt/sources.list.d/monge3d.list
sudo apt update
sudo apt install monge3d
```

Or download `monge3d_<version>-1_amd64.deb` from a release and install it with `sudo apt install ./monge3d_<version>-1_amd64.deb`; it then does not update by itself.

## Server image

To use Monge3D from a browser, hosted on your own server:

```sh
docker pull git.monge3d.org/monge3d/monge3d:latest
```

[SELF-HOSTING.md](SELF-HOSTING.md) says how to run it behind a reverse proxy.

## Checking a download

Each release lists the SHA-256 of its files in `SHA256SUMS`: `sha256sum -c SHA256SUMS --ignore-missing` in the download folder.
