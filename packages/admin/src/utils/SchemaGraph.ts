import {
  createTemporaryId,
  getRelativeDataPath,
  isTemporaryId
} from './data.ts'
import { getRelateKey } from './schema/options.ts'
import {
  isInteger,
  asArray,
  parseDataPath,
  getValueAtDataPath
} from '@ditojs/utils'
import { nanoid } from 'nanoid'
import type { Data, Schema } from './types.ts'

interface Settings {
  type?: 'source' | 'relation'
  schema?: Schema
  internal?: boolean
  related?: boolean
  reference?: string | null
}

// The settings of the data paths, nested by their tokens, with `*` for the
// indices of lists:
interface Graph {
  $settings?: Settings
  [key: string]: Graph | Settings | undefined
}

// Collect the sources and relations of data to serialize their ids for the
// targets 'server' and 'clipboard':
// | --------------------------------------------| --------- | --------- |
// | data                                        | server    | clipboard |
// | --------------------------------------------| --------- | --------- |
// | type: 'relation', internal: false           | keep id   | $label    |
// | type: 'relation', internal: true            | keep id   | new @id   |
// | type: 'relation', internal: true, temporary | ref, #ref | new @id   |
// | type: 'source', related: false              | keep id   | remove id |
// | type: 'source', related: false, temporary   | ref, #id  | remove id |
// | type: 'source', related: true               | keep id   | new @id   |
// | type: 'source', related: true, temporary    | ref, #id  | new @id   |
// | --------------------------------------------| --------- | --------- |
// Data paths are absolute. Relations outside of `dataPath` are external.
// Copies get a new temporary id per id of each list, shared by the relations
// to its items. External relations hold the labels of their options in copies,
// which `serializeData()` writes, as only it has their options.

export class SchemaGraph {
  graph: Graph = {}
  references: Record<string, string> = {}
  dataPath: string

  constructor(dataPath = '') {
    this.dataPath = dataPath
  }

  set(dataPath: string, settings: Settings, defaults?: Settings): void {
    // The graph only holds the data paths inside its own:
    const path = parseDataPath(getRelativeDataPath(dataPath, this.dataPath)!)
    let subGraph = this.graph
    for (const part of path) {
      const key = isInteger(+part) ? '*' : part
      // Tokens hold graphs, only `$settings` holds settings:
      subGraph = (subGraph[key] as Graph | undefined) ??= {}
    }
    subGraph.$settings = {
      ...defaults,
      ...subGraph.$settings,
      ...settings
    }
  }

  addSource(dataPath: string, schema: Schema): void {
    // Default to `related: false`, as `setSourceRelated()` may come first:
    this.set(dataPath, { type: 'source', schema }, { related: false })
  }

  setSourceRelated(dataPath: string): void {
    this.set(dataPath, {
      related: true,
      reference: this.getReferencePrefix(dataPath)
    })
  }

  addRelation(
    dataPath: string,
    relatedDataPath: string | null,
    schema: Schema
  ): void {
    const internal = this.isInternal(relatedDataPath)
    this.set(dataPath, {
      type: 'relation',
      schema,
      internal,
      reference: internal ? this.getReferencePrefix(relatedDataPath) : null
    })
    if (internal) {
      // Internal relations have data paths:
      this.setSourceRelated(relatedDataPath!)
    }
  }

  isInternal(relatedDataPath: string | null): boolean {
    return !!getRelativeDataPath(relatedDataPath, this.dataPath)
  }

  getReferencePrefix(dataPath: string | null): string | null {
    return dataPath
      ? (this.references[dataPath] ??= nanoid(6))
      : null
  }

  flatten(): [string, Settings][] {
    const flatten = (graph: Graph): [string, Settings][] => {
      const entries: [string, Settings][] = []
      // All keys but `$settings`, which `flatten()` reads, hold graphs:
      const subGraphs = Object.entries(graph) as [string, Graph][]
      for (const [key, { $settings, ...subGraph }] of subGraphs) {
        if ($settings) {
          entries.push([key, $settings])
        }
        for (const [subKey, settings] of flatten(subGraph)) {
          entries.push([`${key}/${subKey}`, settings])
        }
      }
      return entries
    }

    return flatten(this.graph)
  }

  serialize(
    sourceSchema: Schema | null,
    data: Data,
    { target }: { target?: 'server' | 'clipboard' }
  ): Data {
    const clipboard = target === 'clipboard'
    const temporaryIds: Record<string, string> = {}
    if (clipboard) {
      // NOTE: Copies of data without a source schema fail here:
      delete data[sourceSchema!.idKey || 'id']
    }
    for (const [dataPath, settings] of this.flatten()) {
      const { type, schema, internal, related, reference } = settings
      const source = type === 'source'
      const relation = type === 'relation'
      if (source || relation && internal) {
        const values = getValueAtDataPath(data, dataPath, () => null)
        // Sources and relations are added with their schemas:
        const idKey = source ? schema!.idKey || 'id' : getRelateKey(schema!)
        for (const value of asArray(values).flat()) {
          const id = value?.[idKey]
          if (id != null) {
            if (clipboard) {
              if (source && !related) {
                // Nothing references the ids of unrelated sources:
                delete value[idKey]
              } else {
                value[idKey] = temporaryIds[`${reference}-${id}`] ??=
                  createTemporaryId()
              }
            } else if (isTemporaryId(id)) {
              // The server wants Objection-style '#id' / '#ref' pairs, unique
              // per reference group, as they reference across the full graph:
              const temporaryId = id.slice(1)
              value[source ? '#id' : '#ref'] = reference
                ? `${reference}-${temporaryId}`
                : temporaryId
              delete value[idKey]
            }
          }
        }
      }
    }
    return data
  }
}
