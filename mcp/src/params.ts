// What a tool is: a file in src/tools/ exporting its name, its title, its description, its
// parameters, whether it acts for the person, the hints AI apps group tools by, and its work. A
// tool that acts for the person needs a login; one that reads what is public does not.

import type { Markets } from '@foundationforest/markets'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { type Context, refuse } from './forest.ts'
import type { Connection } from './connection.ts'

export type Param = {
  name: string
  type: 'string' | 'object' | 'boolean'
  description: string
  required?: boolean
  /** Whether it may also be null. */
  nullable?: boolean
}

export type Args = { [name: string]: unknown }

/** What a tool works with: the index and the markets it reads, how it reaches hosts, and, for a call with a login, the person's connection. */
export type Ctx = Context & {
  /** The markets this copy reads: the directory, each market's file, checkEntry and ask. */
  markets: Markets
  /** The fetch every host is reached with: one that reaches only public addresses, unless told otherwise. */
  hostFetch: typeof fetch
  /** The connection the call's token points to, read and opened in memory for this request; refused with no login, or when its hosts did not answer. */
  connection: () => Promise<Connection>
  /** The person's own addresses this request has seen, each with what an answer says instead: its profiles' by their labels, and the pay addresses of each profile entry it read. */
  own: Map<string, string>
  /** The Forest app's origin, from APP_URL's; none without one, and then no answer holds an app link. */
  app?: string | undefined
}

export type Tool = {
  name: string
  /** Its name for people, in an AI app's list of tools. */
  title: string
  /** What it does, what each parameter is and what it answers, in plain words: never a line to the AI, whose rules are the server's instructions. */
  description: string
  params: Param[]
  /** Whether it acts for the person, and so needs a login. */
  login: boolean
  /** The MCP specification's hints, all three, as both app directories require: whether it only reads, whether it may destroy, and whether it reaches outside this copy. */
  annotations: ToolAnnotations & { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean }
  run: (args: Args, ctx: Ctx) => Promise<unknown>
}

const KINDS: { [type in Param['type']]: string } = { string: 'text', object: 'an object', boolean: 'true or false' }

/** A tool's arguments, checked: every required one there, each of its type, and nothing else. */
export function checkArgs(tool: Pick<Tool, 'name' | 'params'>, args: Args): Args {
  for (const name of Object.keys(args)) if (!tool.params.some((p) => p.name === name)) refuse(`${tool.name} takes no ${name}`)
  for (const p of tool.params) {
    const value = args[p.name]
    if (value === undefined) {
      if (p.required) refuse(`${tool.name} needs ${p.name}`)
      continue
    }
    if (value === null && p.nullable) continue
    const ok =
      p.type === 'string'
        ? typeof value === 'string'
        : p.type === 'boolean'
          ? typeof value === 'boolean'
          : value !== null && typeof value === 'object' && !Array.isArray(value)
    if (!ok) refuse(`${p.name} is ${KINDS[p.type]}${p.nullable ? ', or null' : ''}`)
  }
  return args
}
