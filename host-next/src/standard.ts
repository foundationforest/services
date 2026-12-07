// The standard's own framing, which its hosts package uses but does not export: splitting items and
// knocks off a request (two blocks each, as entries are three), writing what a page holds, and reading a
// listed key's signing key. Taken from the package's build by path, at the pin, so a host here frames
// bytes exactly as the standard does and writes none of it again. The path is the same on a
// checkout and in the image: standard.sh builds the standard at ../standard-next beside host-next.

export { blocks, splitUnits } from '../../standard-next/hosts/dist/signed.js'
export { bytesOf, concat, u32, utf8 } from '../../standard-next/hosts/dist/bytes.js'
