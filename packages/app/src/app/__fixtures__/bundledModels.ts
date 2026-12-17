import { Model } from '../../models/index.ts'

// Bundlers rename classes that share a name, e.g. `Admin` to `Admin$1`:
class Admin$1 extends Model {}

export { Admin$1 as Admin }
