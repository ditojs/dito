import { TimestampedMixin } from '../mixins/index.ts'
import { Model } from './Model.ts'

export class TimestampedModel extends TimestampedMixin(Model) {}
