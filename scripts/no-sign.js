/**
 * Rust++ ships unsigned (no code-signing certificate).
 *
 * Without this hook electron-builder downloads and unpacks its winCodeSign
 * toolchain, which contains macOS symlinks that Windows refuses to create
 * unless the build runs elevated or with Developer Mode enabled. Supplying an
 * explicit no-op signer skips that step entirely.
 */
exports.default = async function sign() {
  // intentionally unsigned
}
