import { Storage } from './Storage.ts'
import { DiskStorage } from './DiskStorage.ts'
import { S3Storage } from './S3Storage.ts'

Storage.register(DiskStorage)
Storage.register(S3Storage)

export * from './AssetFile.ts'
export { Storage }
export type {
  StorageConfigs,
  CommonStorageConfig,
  S3StorageConfig,
  DiskStorageConfig,
  StorageConfig,
  ListedFile,
  StorageFile
} from './Storage.ts'
