# Install Apexo

Apexo ships as a terminal UI / CLI via npm (`apexo-code`) and as a Desktop application via [GitHub Releases](https://github.com/cluster1900/apexo-code/releases).

Supported platforms (5 targets for both TUI/CLI and Desktop):

- macOS Apple Silicon (`arm64`)
- Windows (`x64`, `arm64`)
- Linux (`x64`, `arm64`, glibc)

The current CLI builds require glibc on Linux and AVX2 on x64. For Intel Macs, musl Linux, or older x64 CPUs without AVX2, use the matching CLI archive from [v1.3.7](https://github.com/cluster1900/apexo-code/releases/tag/v1.3.7). Keep both executables together. New releases distribute the CLI through npm.

## Install the TUI / CLI with npm

Install [Node.js](https://nodejs.org/) 22 or newer, then run:

```bash
npm install -g apexo-code
apexo --version
apexo --help
```

To install a pinned version (for example `1.0.0`):

```bash
npm install -g apexo-code@1.0.0
```

The package selects the prebuilt binary for your operating system and CPU architecture. A separate Bun or Rust installation is not required. Do not pass `--omit=optional`: the platform executable is installed as an optional dependency.

If the shell cannot find `apexo`, run `npm prefix -g` and check your `PATH`. On macOS/Linux the executable directory is `<prefix>/bin`; on Windows it is the prefix itself. Open a new terminal after updating `PATH`. With a Node version manager, use that manager's Node installation rather than running npm with `sudo`.

## Install Desktop

Download the installer matching your system from the [latest release](https://github.com/cluster1900/apexo-code/releases/latest) Assets:

| System                | Desktop download                          | Installation                                                                                        |
| --------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| macOS Apple Silicon   | `apexo-desktop-mac-arm64.dmg` (or `.zip`) | Open the DMG and drag Apexo to Applications; or extract the ZIP and move Apexo.app to Applications. |
| Windows x64           | `apexo-desktop-win-x64.exe`               | Run the installer; it installs for the current user.                                                |
| Windows ARM64         | `apexo-desktop-win-arm64.exe`             | Run the installer; it installs for the current user.                                                |
| Linux x64             | `apexo-desktop-linux-x86_64.AppImage`     | Make executable with `chmod +x`, then run it.                                                       |
| Debian/Ubuntu x64     | `apexo-desktop-linux-amd64.deb`           | `sudo apt install ./apexo-desktop-linux-amd64.deb`                                                  |
| Fedora/RHEL x64       | `apexo-desktop-linux-x86_64.rpm`          | `sudo dnf install ./apexo-desktop-linux-x86_64.rpm`                                                 |
| Linux ARM64           | `apexo-desktop-linux-arm64.AppImage`      | Make executable with `chmod +x`, then run it.                                                       |
| Debian/Ubuntu ARM64   | `apexo-desktop-linux-arm64.deb`           | `sudo apt install ./apexo-desktop-linux-arm64.deb`                                                  |
| Fedora/RHEL ARM64     | `apexo-desktop-linux-aarch64.rpm`         | `sudo dnf install ./apexo-desktop-linux-aarch64.rpm`                                                |

The current macOS Desktop build is ad-hoc signed and not notarized; the Windows builds have no publisher signature. Review operating system trust prompts using the source repository and `SHA256SUMS` below. For macOS, use the system's **Privacy & Security** controls if the app is blocked.

Desktop includes its own runtime; installing npm or the CLI separately is not required. Packaged Desktop releases automatically check GitHub Releases in the background, download the matching installer, verify its SHA-256 hash against `SHA256SUMS` (and GitHub release asset digests) during download and again before installation, and prompt before installing. You can also check manually from the app menu, Help dialog, or Settings -> Updates.

## Verify a Desktop download

Download `SHA256SUMS` from the **same release** as your installer and place both files in the same directory.

On Linux:

```bash
sha256sum --ignore-missing -c SHA256SUMS
```

On macOS:

```bash
shasum -a 256 apexo-desktop-mac-arm64.dmg
```

In PowerShell:

```powershell
Get-FileHash .\apexo-desktop-win-x64.exe -Algorithm SHA256
Select-String -Path .\SHA256SUMS -Pattern 'apexo-desktop-win-x64.exe$'
```

Compare the hexadecimal hashes, ignoring letter case.

## First run, updates, and removal

```bash
apexo auth login       # connect a provider or configure an API key
apexo models           # inspect available models
apexo                  # start the terminal UI in the current directory
apexo run "explain this project"
```

See the [README provider guide](../README.md#providers) for connection options.

For npm updates, run `npm install -g apexo-code@latest`. For removal, use `npm uninstall -g apexo-code`. Application data and credentials are stored separately from binaries and are not removed by uninstalling the package.
