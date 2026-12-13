// A small world for the place file's tests, kept here, in GeoNames' own formats, served on loopback
// as GeoNames serves them: its four files, cities500 zipped. Towns and city sections on every
// continent, other names in several languages and scripts, namesakes of one band, a place no longer
// there, places across 180 degrees, nine villages at one point, a capital whose state bears its own
// name, and sections with their city across 180 degrees and near a pole. Nothing here reaches
// GeoNames.

import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'

import { build, type Check } from '../scripts/places.ts'

const tsv = (lines: Array<Array<string | number>>) => lines.map((r) => r.join('\t')).join('\n') + '\n'

/** A cities500 line: GeoNames' 19 columns, its other names comma-separated. */
const city = (id: number, name: string, lat: number, lon: number, feature: string, cc: string, a1: string, a2: string, people: number, others = '') =>
  [id, name, name, others, lat, lon, 'P', feature, cc, '', a1, a2, '', '', people, '', '', '', '2026-01-01']

export const CITIES = tsv([
  city(1, 'Monterrey', 25.68435, -100.31721, 'PPLA', 'MX', '19', '039', 1135512),
  city(2, 'Monterrey', 16.06112, -93.36898, 'PPL', 'MX', '05', '107', 1086),
  city(3, 'San Nicolás de los Garza', 25.74167, -100.30222, 'PPL', 'MX', '19', '046', 412199),
  city(4, 'San Nicolás', 16.5, -93.0, 'PPL', 'MX', '05', '107', 600),
  city(5, 'San Pedro Garza García', 25.66158, -100.4034, 'PPL', 'MX', '19', '019', 132128),
  city(6, 'Mexico City', 19.42847, -99.12766, 'PPLC', 'MX', '09', '', 12294193, 'CDMX,Ciudad de Mexico,Ciudad de México,Mexico City'),
  city(7, 'Chamberí', 40.43404, -3.70379, 'PPLX', 'ES', '29', 'M', 145934),
  city(8, 'Madrid', 40.4165, -3.70256, 'PPLC', 'ES', '29', 'M', 3255944),
  city(9, 'Madrid', 4.73245, -74.26419, 'PPLA2', 'CO', '33', '25430', 135000),
  city(10, 'Colonia del Valle', 19.3861, -99.162, 'PPLX', 'MX', '09', '', 250000),
  city(11, 'Sant Cugat del Vallès', 41.4706, 2.0861, 'PPL', 'ES', '56', 'B', 90000),
  city(12, 'Ciudad Perdida', 20.0, -100.0, 'PPLQ', 'MX', '19', '039', 5000),
  city(13, 'Matei', -16.69, 179.99, 'PPL', 'FJ', '03', '', 700),
  // Other names: in other languages and scripts, a code, a machine spelling in lower case, one
  // spelled as the main name, and one twice.
  city(14, 'Munich', 48.13743, 11.57549, 'PPLA', 'DE', '02', '091', 1505005, 'MUC,Monaco di Baviera,Muenchen,Munchen,München,München,myunhen'),
  city(15, 'Ottobrunn bei München', 48.0649, 11.6633, 'PPL', 'DE', '02', '091', 21000),
  city(16, 'Rome', 41.89193, 12.51133, 'PPLC', 'IT', '07', 'RM', 2318895, 'Rom,Roma,Rome,Róma,roma'),
  city(24, 'Roma', -29.4467, 27.7081, 'PPL', 'LS', '', '', 9000),
  city(17, 'La Romana', 18.42733, -68.97285, 'PPLA', 'DO', '12', '', 208437),
  city(18, 'Tokyo', 35.6895, 139.69171, 'PPLC', 'JP', '40', '', 9733276, 'Tokio,東京,東京都'),
  city(19, 'Shibuya', 35.6589, 139.70665, 'PPLX', 'JP', '40', '', 230609),
  // Names whose script has vowel signs, which the text search would split a word at, and accents
  // that are not Latin.
  city(25, 'Dhaka', 23.7104, 90.40744, 'PPLC', 'BD', '81', '', 10356500, 'Dacca,ঢাকা'),
  city(26, 'Bangkok', 13.75398, 100.50144, 'PPLC', 'TH', '40', '', 5104476, 'Krung Thep,กรุงเทพมหานคร'),
  city(27, 'Athens', 37.98376, 23.72784, 'PPLC', 'GR', 'ESYE31', '', 664046, 'Atene,Αθήνα'),
  // A capital whose state bears its own name, in English: found by another name, it stands alone
  // with its country.
  city(28, 'Vienna', 48.20849, 16.37208, 'PPLC', 'AT', '09', '', 1691468, 'Bécs,Wien'),
  // Two of one band, the whole name typed, one by its own name and one by another.
  city(20, 'Aldea', 16.2, -93.1, 'PPL', 'MX', '05', '107', 600),
  city(21, 'Pueblo', 16.3, -93.2, 'PPL', 'MX', '05', '107', 700, 'Aldea'),
  // A section with no place within 30 km but sections, and a town with no state.
  city(22, 'Barrio Solo', -17.3, 178.4, 'PPLX', 'FJ', '03', '', 900),
  city(23, 'Levuka', -17.68, 178.83, 'PPL', 'FJ', '', '', 1100),
  // Nine villages at one point, of one size.
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => city(30 + n, `Pinar ${n}`, -29.9, 28.4, 'PPL', 'LS', '', '', 600)),
  // A section and its city 11.12 km apart across 180 degrees, and two 19.69 km apart at 80
  // degrees north, where a degree of longitude is 19.3 km: each city is within 30 km of its section.
  city(40, 'Puerto Este', 0, 179.95, 'PPLX', 'KI', '', '', 900),
  city(41, 'Ciudad Oeste', 0, -179.95, 'PPL', 'KI', '', '', 20000),
  city(42, 'Barrio Norte', 80, 10.99, 'PPLX', 'SJ', '', '', 800),
  city(43, 'Villa Polar', 80, 12.01, 'PPL', 'SJ', '', '', 2000),
])
export const ADMIN1 = tsv([
  ['MX.19', 'Nuevo León', 'Nuevo Leon', 3522542],
  ['MX.05', 'Chiapas', 'Chiapas', 3531011],
  ['MX.09', 'Mexico City', 'Mexico City', 3527646],
  ['ES.29', 'Madrid', 'Madrid', 3117732],
  ['ES.56', 'Catalonia', 'Catalonia', 3336901],
  ['CO.33', 'Cundinamarca', 'Cundinamarca', 3685413],
  ['FJ.03', 'Northern', 'Northern', 2194370],
  ['DE.02', 'Bavaria', 'Bavaria', 2951839],
  ['IT.07', 'Lazio', 'Lazio', 3174976],
  ['DO.12', 'La Romana', 'La Romana', 3500956],
  ['JP.40', 'Tokyo', 'Tokyo', 1850144],
  ['BD.81', 'Dhaka Division', 'Dhaka Division', 1337179],
  ['TH.40', 'Bangkok', 'Bangkok', 1609348],
  ['GR.ESYE31', 'Attica', 'Attica', 6692632],
  ['AT.09', 'Vienna', 'Vienna', 2761367],
])
export const ADMIN2 = tsv([
  ['MX.19.039', 'Monterrey', 'Monterrey', 1],
  ['MX.05.107', 'Villaflores', 'Villaflores', 2],
  ['MX.19.046', 'San Nicolás de los Garza', 'San Nicolas de los Garza', 3],
  ['MX.19.019', 'San Pedro Garza García', 'San Pedro Garza Garcia', 4],
  ['ES.29.M', 'Provincia de Madrid', 'Provincia de Madrid', 5],
  ['ES.56.B', 'Província de Barcelona', 'Provincia de Barcelona', 6],
  ['CO.33.25430', 'Madrid', 'Madrid', 7],
  ['DE.02.091', 'Upper Bavaria', 'Upper Bavaria', 8],
  ['IT.07.RM', 'Città metropolitana di Roma Capitale', 'Citta metropolitana di Roma Capitale', 9],
])
export const COUNTRIES = '# GeoNames country info\n#ISO\tISO3\tISO-Numeric\tfips\tCountry\n' + tsv([
  ['MX', 'MEX', 484, 'MX', 'Mexico'],
  ['ES', 'ESP', 724, 'SP', 'Spain'],
  ['CO', 'COL', 170, 'CO', 'Colombia'],
  ['FJ', 'FJI', 242, 'FJ', 'Fiji'],
  ['DE', 'DEU', 276, 'GM', 'Germany'],
  ['IT', 'ITA', 380, 'IT', 'Italy'],
  ['DO', 'DOM', 214, 'DR', 'Dominican Republic'],
  ['JP', 'JPN', 392, 'JA', 'Japan'],
  ['LS', 'LSO', 426, 'LT', 'Lesotho'],
  ['BD', 'BGD', 50, 'BG', 'Bangladesh'],
  ['TH', 'THA', 764, 'TH', 'Thailand'],
  ['GR', 'GRC', 300, 'GR', 'Greece'],
  ['AT', 'AUT', 40, 'AU', 'Austria'],
  ['KI', 'KIR', 296, 'KR', 'Kiribati'],
  ['SJ', 'SJM', 744, 'SV', 'Svalbard and Jan Mayen'],
])

/**
 * One file in a zip, as GeoNames serves cities500: its header, its data, deflated (method 8) or
 * stored (0), then the zip's directory and its end.
 */
export function zip(name: string, data: Uint8Array, method: 0 | 8 = 8): Buffer {
  const packed = method === 8 ? deflateRawSync(data) : Buffer.from(data)
  const named = Buffer.from(name)
  const crc = crc32(data)
  const header = Buffer.alloc(30)
  header.writeUInt32LE(0x04034b50, 0)
  header.writeUInt16LE(20, 4)
  header.writeUInt16LE(method, 8)
  header.writeUInt32LE(crc, 14)
  header.writeUInt32LE(packed.length, 18)
  header.writeUInt32LE(data.length, 22)
  header.writeUInt16LE(named.length, 26)
  const entry = Buffer.alloc(46)
  entry.writeUInt32LE(0x02014b50, 0)
  entry.writeUInt16LE(20, 4)
  entry.writeUInt16LE(20, 6)
  entry.writeUInt16LE(method, 10)
  entry.writeUInt32LE(crc, 16)
  entry.writeUInt32LE(packed.length, 20)
  entry.writeUInt32LE(data.length, 24)
  entry.writeUInt16LE(named.length, 28)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(46 + named.length, 12)
  end.writeUInt32LE(30 + named.length + packed.length, 16)
  return Buffer.concat([header, named, packed, entry, named, end])
}

export type Sources = { geonames: string; asked: string[]; busy: Set<string>; close(): Promise<void> }

/** GeoNames on loopback. A path in `busy` answers 429 once, with Retry-After: 0. */
export async function serveSources(): Promise<Sources> {
  const files: Record<string, Uint8Array> = {
    '/geonames/dump/countryInfo.txt': new TextEncoder().encode(COUNTRIES),
    '/geonames/dump/admin1CodesASCII.txt': new TextEncoder().encode(ADMIN1),
    '/geonames/dump/admin2Codes.txt': new TextEncoder().encode(ADMIN2),
    '/geonames/dump/cities500.zip': zip('cities500.txt', new TextEncoder().encode(CITIES)),
  }
  const asked: string[] = []
  const busy = new Set<string>()
  const server: Server = createServer((req, res) => {
    const path = req.url ?? '/'
    asked.push(path)
    if (busy.delete(path)) {
      res.writeHead(429, { 'retry-after': '0' }).end()
      return
    }
    const file = files[path]
    if (!file) res.writeHead(404).end()
    else res.writeHead(200, { 'last-modified': 'Tue, 17 Nov 2026 02:51:17 GMT' }).end(file)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  return { geonames: `${base}/geonames`, asked, busy, close: () => new Promise((resolve) => server.close(() => resolve())) }
}

export const tmp = () => mkdtempSync(join(tmpdir(), 'index-places-'))

/** The small world's place file, built in a new directory. */
export async function buildFixture(sources: Sources, o: { dir?: string; checks?: Check[]; log?: (line: string) => void } = {}) {
  return build({ dir: o.dir ?? tmp(), sources: { geonames: sources.geonames }, checks: o.checks, log: o.log })
}
