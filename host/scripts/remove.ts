// Removals by whoever runs the host, run by hand on the server beside the running host, never over
// the network: no route asks for them, and nothing here listens. Each opens the database the host
// uses, DATA_DIR/host.sqlite, does one thing in one transaction, and says what it did. The running
// host reads the same file, so it serves nothing removed from the next request on, and its sweep
// deletes a removed file's bytes from the disk or bucket. README.md, Removals.
//
//   npm run remove -- entry <id>               an entry, by its id; a profile entry takes its folder
//   npm run remove -- file <sha256>            a file's bytes, by their hash
//   npm run remove -- conversation <address>   a conversation's items
//   npm run remove -- stop <folder id>         stop a folder writing here; it can still leave
//   npm run remove -- unstop <folder id>       let it write again
//
// Nothing removed is taken again: the same entry, the same bytes, an item at that address.

import { join, resolve } from 'node:path'
import { env, argv, exit } from 'node:process'
import { Store } from '../src/store.ts'
import { is32 } from '../src/money.ts'

const [what, value] = argv.slice(2)
const usage = 'npm run remove -- entry <id> | file <sha256> | conversation <address> | stop <folder id> | unstop <folder id>'
const shaped: Record<string, (v: string) => boolean> = {
  entry: (v) => /^[0-9a-f]{64}$/.test(v),
  file: (v) => /^[0-9a-f]{64}$/.test(v),
  conversation: is32,
  stop: is32,
  unstop: is32,
}
if (!what || !value || !shaped[what]) {
  console.error(usage)
  exit(2)
}
if (!shaped[what](value)) {
  console.error(`not a ${what === 'stop' || what === 'unstop' ? 'folder id' : what === 'file' ? 'hash' : what === 'entry' ? 'entry id' : 'conversation address'}: ${usage}`)
  exit(2)
}
const store = new Store(join(resolve(env.DATA_DIR ?? './data'), 'host.sqlite'))
try {
  if (what === 'entry') console.log(store.removeEntry(value) ? 'removed, and kept from coming back' : 'none held; kept from coming here')
  else if (what === 'file') console.log(store.removeFile(value) ? 'removed; its bytes go at the next sweep, and are kept from coming back' : 'none held; kept from coming here')
  else if (what === 'conversation') console.log(`${store.deleteConversation(value)} items deleted; no item is taken there again`)
  else {
    store.stop(value, what === 'stop')
    console.log(what === 'stop' ? 'stopped: it can still leave, and take entries down' : 'it can write again')
  }
} finally {
  store.close()
}
