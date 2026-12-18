export function wslPackage(name: string, version: string, machine: string) {
  const arch = machine === "x86_64" ? "x64" : machine === "aarch64" ? "arm64" : undefined
  if (!arch || !/^(?:@[a-z0-9-]+\/)?[a-z0-9-]+$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version)) return
  const pkg = `${name}-linux-${arch}`
  const base = `https://registry.npmjs.org/${pkg}`
  return {
    metadata: `${base}/${version}`,
    tarball: `${base}/-/${pkg.split("/").at(-1)}-${version}.tgz`,
  }
}

// WSL only needs the two Linux executables. Verify the registry digest and
// the staged CLI version before replacing either installed executable.
export const wslInstallScript = `set -euo pipefail
mkdir -p "$HOME/.apexo/bin"
stage=$(mktemp -d "$HOME/.apexo/install.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cd "$stage"
curl --fail --silent --show-error --location --proto '=https' "$1" -o package.tgz
printf '%s  package.tgz\\n' "$2" | sha512sum -c -
tar -xzf package.tgz package/bin/apexo package/bin/apexo-workflow-script
for bin in apexo apexo-workflow-script; do
  test -f "package/bin/$bin" && test ! -L "package/bin/$bin" || exit 1
  chmod 755 "package/bin/$bin"
done
test "$(package/bin/apexo --version)" = "$3"
mv -f package/bin/apexo-workflow-script "$HOME/.apexo/bin/apexo-workflow-script"
mv -f package/bin/apexo "$HOME/.apexo/bin/apexo"`

export const wslResolveScript = `if [ -x "$HOME/.apexo/bin/apexo" ]; then
  printf '%s\\n' "$HOME/.apexo/bin/apexo"
else
  executable=$(command -v apexo || true)
  case "$executable" in
    /mnt/*) ;;
    /*) printf '%s\\n' "$executable" ;;
  esac
fi`
