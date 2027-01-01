<template lang="pug">
.dito-upload(
  ref="element"
  :class="{ 'dito-upload--drop-target': isDropTarget }"
)
  //- Render the upload component invisibly at the root, and delegate the clicks
  //- of the upload buttons further below to it:
  VueUpload.dito-upload__input(
    ref="upload"
    v-model="uploads"
    :inputId="componentPath"
    :name="dataPath"
    :disabled="disabled"
    :postAction="uploadPath ?? undefined"
    :customAction="uploadPath ? uploadFile : undefined"
    :headers="uploadOptions?.headers"
    :extensions="extensions"
    :accept="accept"
    :multiple="multiple"
    :size="maxSize"
    :drop="true"
    :dropDirectory="true"
    @input-filter="onInputFilter"
    @input-file="onInputFile"
  )
  table.dito-table.dito-table--separators.dito-table--background
    //- Styling comes from `DitoTableHead`
    thead.dito-table-head
      tr
        th(scope="col")
          span File
        th(scope="col")
          span Size
        th(scope="col")
          span Status
        th(scope="col")
          span
    DitoDraggable(
      :modelValue="files"
      as="tbody"
      :options="getDraggableOptions()"
      :draggable="draggable"
    )
      template(
        v-if="multiple || !isUploadActive"
      )
        //- Stored files have unique keys, uploading files unique ids:
        tr(
          v-for="(file, index) in files"
          :key="file.key ?? file.id ?? file.name"
        )
          td(
            v-if="render"
            v-html="renderFile(file, index)"
          )
          td(
            v-else-if="downloadUrls[index]"
          )
            a(
              :download="file.name"
              :href="downloadUrls[index]"
              target="_blank"
              @click.prevent="onClickDownload(file, index)"
            )
              DitoUploadFile(
                :file="file"
                :upload="getUpload(file)"
                :thumbnail="thumbnails"
                :thumbnailUrl="thumbnailUrls[index]"
              )
          td(
            v-else
          )
            DitoUploadFile(
              :file="file"
              :upload="getUpload(file)"
              :thumbnail="thumbnails"
              :thumbnailUrl="thumbnailUrls[index]"
            )
          td.dito-upload__size {{ formatFileSize(file.size) }}
          td.dito-upload__status
            template(
              v-if="file.upload"
            )
              template(
                v-if="file.upload.success"
              )
                | Uploaded
              template(
                v-else-if="getUpload(file)?.error"
              )
                | Error: {{ getUpload(file)?.error }}
              template(
                v-else-if="getUpload(file)?.active"
              )
                | Uploading...
            template(
              v-else
            )
              | Stored
          td.dito-table__buttons
            .dito-buttons.dito-buttons--round
              template(
                v-if="!multiple"
              )
                DitoClipboard(
                  v-if="schema.clipboard"
                  v-bind="clipboardAttributes"
                  @paste="pasteFiles"
                )
                DitoButton.dito-button--upload(
                  :title="uploadTitle"
                  @click="onClickUpload"
                )
              DitoDragHandle(
                v-if="draggable"
                :disabled="disabled"
                @move="delta => moveItem(index, delta)"
              )
              DitoButton(
                v-if="deletable"
                :verb="verbs.delete"
                :disabled="disabled"
                @click="deleteFile(file)"
              )
    tfoot(
      v-if="multiple || isUploadActive || !hasFiles"
    )
      tr
        td(:colspan="4")
          .dito-upload__footer
            DitoProgress.dito-upload__progress(
              v-if="isUploadActive"
              :value="uploadProgress"
              :max="100"
            )
            .dito-buttons.dito-buttons--round
              DitoButton(
                v-if="isUploadActive"
                @click.prevent="cancelUpload"
              ) Cancel
              template(
                v-if="multiple || !hasFiles"
              )
                DitoClipboard(
                  v-if="schema.clipboard"
                  v-bind="clipboardAttributes"
                  @paste="pasteFiles"
                )
                DitoButton.dito-button--upload(
                  :title="uploadTitle"
                  @click="onClickUpload"
                )
</template>

<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch
} from 'vue'
import { fieldProps, useField } from '../composables/useField.ts'
import { useSortable } from '../composables/useSortable.ts'
import DitoDragHandle from '../components/DitoDragHandle.vue'
import DitoClipboard from '../components/DitoClipboard.vue'
import { DitoButton, DitoProgress } from '@ditojs/ui/src'
import {
  getUploadLimits,
  isAcceptedFile,
  asFiles,
  getStoredFiles
} from '../utils/upload.ts'
import { appendDataPath } from '../utils/data.ts'
import { getMultipleValue } from '../utils/schema/value.ts'
import { downloadBlob, getResourceUrl, getVerbs } from '../utils/services.ts'
import {
  fetchBlob,
  getUploadOptions,
  resolveDownloadUrl
} from '../utils/request.ts'
import { confirmAndRemove } from '../utils/dialogs.ts'
import { getHtml } from '../utils/html.ts'
import { isArray, clone, formatFileSize } from '@ditojs/utils'
import VueUpload, { type VueUploadItem } from 'vue-upload-component'
import { fileDropTargetsKey } from '../utils/keys.ts'
import type { Data } from '../utils/types.ts'

const props = defineProps(fieldProps)
const field = useField(props)
const {
  value,
  context,
  createContext,
  services,
  componentPath,
  disabled,
  onChange,
  element
} = field
const { adminContext } = services
const getModel = () => services.dataContext!.model
const fileDropTargets = inject(fileDropTargetsKey)!
const upload = useTemplateRef<InstanceType<typeof VueUpload>>('upload')
const uploads = ref<any[]>([])
let removeDropTarget: (() => void) | null = null
// The file that single uploads replace, restored when they fail:
let replacedFile: any = null
// Settle the data model's pending loads of running uploads:
const settleUploadById = new Map<string, () => void>()

const { getSchemaValue } = field
const multiple = computed(() => getMultipleValue(props.schema, context))
const render = computed(() =>
  getSchemaValue('render', { type: Function, default: null })
)
const files = computed(() => asFiles(value.value))
// Only multiple files are dragged or added, as the value itself:
const listEntry = computed(() => ({
  schema: props.schema,
  list: files.value,
  dataPath: props.dataPath
}))

const { getDraggableOptions, moveItem } = useSortable({
  getListEntry: () => listEntry.value,
  onChange
})

// The upload component replaces its file objects on each update, so the
// value's files refer to their upload by id:
const uploadsById = computed(
  () => new Map(uploads.value.map(upload => [upload.id, upload]))
)
const hasUploads = computed(() => uploads.value.length > 0)

const isUploadReady = computed(
  () => (
    hasUploads.value &&
    !(upload.value!.active || upload.value!.uploaded)
  )
)

// Views without resource can't upload, see `api.resources.upload()`:
const uploadPath = computed(() =>
  services.resourceContext
    ? getResourceUrl(services, {
        type: 'upload',
        method: 'post',
        path: adminContext.api.normalizePath(props.dataPath)
      })
    : null
)

const uploadOptions = computed(() =>
  uploadPath.value
    ? getUploadOptions(adminContext.api, uploadPath.value, adminContext.user)
    : null
)

const getFileContext = (file: any, index: number) =>
  multiple.value
    ? createContext({
        value: file,
        data: files.value,
        itemDataPath: props.dataPath,
        dataPath: appendDataPath(props.dataPath, index)
      })
    : context

const getDownloadUrl = (file: any, index: number) =>
  file.url
    ? file.url
    : !file.upload || file.upload.success
      ? getSchemaValue('downloadUrl', {
          type: String,
          default: null,
          context: getFileContext(file, index)
        })
      : null

const downloadUrls = computed(() =>
  // Resolve like `fetchBlob()`, for links and clicks to match:
  files.value.map((file, index) => {
    const url = getDownloadUrl(file, index)
    return url ? resolveDownloadUrl(adminContext.api, url) : null
  })
)

const getFileIndex = (file: any) =>
  multiple.value && value.value
    ? value.value.findIndex((it: any) => it.id === file.id)
    : -1

const addFile = (file: any) => {
  if (multiple.value) {
    if (value.value) {
      getModel().insert(listEntry.value, value.value.length, file)
    } else {
      value.value = [file]
    }
  } else {
    value.value = file
  }
}

const replaceFile = (file: any, newFile: any) => {
  if (multiple.value) {
    const index = getFileIndex(file)
    if (index >= 0) {
      if (newFile) {
        getModel().set(
          {
            data: value.value,
            name: index,
            dataPath: appendDataPath(props.dataPath, index)
          },
          newFile
        )
      } else {
        getModel().remove(listEntry.value, index)
      }
    }
  } else {
    value.value = newFile
  }
}

const removeFile = (file: any) => replaceFile(file, null)

const uploadLimits = computed(() => getUploadLimits(props.schema, context))

const settleUpload = (id: string) => {
  settleUploadById.get(id)?.()
  settleUploadById.delete(id)
}

// `VueUpload` handles the files dropped on its parent, see `:drop="true"`:
const updateDropTarget = () => {
  removeDropTarget?.()
  removeDropTarget = disabled.value
    ? null
    : fileDropTargets.add(element.value)
}

watch(disabled, updateDropTarget)

// Upload added files right away:
watch(isUploadReady, ready => {
  if (ready) {
    nextTick(() => {
      upload.value!.active = true
    })
  }
})

onMounted(updateDropTarget)

onUnmounted(() => {
  removeDropTarget?.()
  for (const settleUpload of settleUploadById.values()) {
    settleUpload()
  }
})

const verbs = computed(() => getVerbs(services))

// Dragged files' types can't be read before the drop, so ignore `accept`:
const isDropTarget = computed(
  () => fileDropTargets.isDraggingFiles && !disabled.value
)

const uploadTitle = computed(() =>
  multiple.value ? 'Upload Files' : 'Upload File'
)

const thumbnailUrls = computed(() =>
  files.value.map((file, index) =>
    !file.upload || file.upload.success
      ? getSchemaValue('thumbnailUrl', {
          type: String,
          default: null,
          context: getFileContext(file, index)
        }) || (
          file.type.startsWith('image/')
            ? file.url
            : null
        )
      : null
  )
)

const extensions = computed(() => uploadLimits.value.extensions)

const accept = computed(() => {
  const accept = getSchemaValue('accept', { type: Array })
  return isArray(accept) ? accept.join(',') : accept
})

const maxSize = computed(() => uploadLimits.value.maxSize)

const draggable = computed(
  () => (
    getSchemaValue('draggable', { type: Boolean, default: false }) &&
    files.value.length > 1
  )
)

const deletable = computed(() =>
  getSchemaValue('deletable', { type: Boolean, default: false })
)

const thumbnails = computed(() => {
  const thumbnails = getSchemaValue('thumbnails', {
    type: [Boolean, String],
    default: () => !!props.schema.thumbnailUrl
  })
  return thumbnails === true ? 'medium' : thumbnails || null
})

const hasFiles = computed(() => files.value.length > 0)

// Shared by the clipboards in the footer and in the row of single files:
const clipboardAttributes = computed(() => ({
  clipboard: props.schema.clipboard,
  name: props.schema.name,
  label: field.labelText.value,
  type: 'upload',
  hasData: getStoredFiles(value.value).length > 0,
  getData: () => ({ files: getStoredFiles(value.value) }),
  getUploadEntries: (data: any) => [
    {
      data,
      name: 'files',
      dataPath: props.dataPath,
      limits: uploadLimits.value
    }
  ],
  createContext,
  disabled: disabled.value || field.readonly.value
}))

const isUploadActive = computed(
  () => hasUploads.value && upload.value!.active
)

const uploadProgress = computed(
  () => (
    uploads.value.reduce((total, file) => total + +file.progress!, 0) /
    uploads.value.length
  )
)

function renderFile(file: any, index: number) {
  return getHtml(render.value(getFileContext(file, index)))
}

function getUpload(file: any) {
  return file.upload
    ? (uploadsById.value.get(file.upload.id) ?? null)
    : null
}

async function deleteFile(file: any) {
  await confirmAndRemove(services, {
    label: file.name,
    // The form still needs to be saved:
    isTransient: true,
    remove: () => {
      // The files may have changed while the dialog was open, and stored
      // files may not have ids:
      const index = files.value.indexOf(file)
      if (index < 0) {
        return false
      }
      if (multiple.value) {
        getModel().remove(listEntry.value, index)
      } else {
        value.value = null
      }
      if (file.upload) {
        upload.value!.remove(file.upload.id)
      }
      onChange()
    }
  })
}

// Added files refer to their upload with `upload: { id, success }`,
// `success` telling `serializeValue()` which files were stored:
function onInputFile(newFile: any, oldFile: any) {
  if (newFile && !oldFile) {
    const { id, name, size } = newFile
    // Uploads that replace a running upload restore the same file:
    if (!multiple.value && value.value?.upload?.success !== false) {
      replacedFile = value.value
    }
    addFile({ id, name, size, upload: { id, success: false } })
    // Submitting waits for the upload, which writes the stored file:
    const { promise, resolve } = Promise.withResolvers<void>()
    settleUploadById.set(id, resolve)
    getModel().trackPendingLoad(promise)
  } else if (newFile && oldFile) {
    const { success, error } = newFile
    if (success) {
      const file = newFile.response[0]
      if (file) {
        file.upload = { id: newFile.id, success: true }
        replaceFile(newFile, file)
      } else {
        removeFile(newFile)
      }
      onChange()
      settleUpload(newFile.id)
    } else if (error) {
      replaceFile(newFile, replacedFile)
      settleUpload(newFile.id)
      const messages: Record<string, string> = {
        abort: 'Upload aborted',
        denied: 'Upload denied',
        extension: `Unsupported file-type: ${newFile.name}`,
        network: 'Network error encountered during upload',
        server: 'Server error occurred during upload',
        size: `File is too large: ${formatFileSize(newFile.size)}`,
        timeout: 'Timeout occurred during upload'
      }
      const text = messages[error] || `Unknown File Upload Error: '${error}'`
      adminContext.notify({
        type: 'error',
        error,
        title: 'File Upload Error',
        text
      })
    }
  } else {
    // The upload was removed:
    settleUpload(oldFile.id)
  }
}

// Ask to log in first if the session expired, instead of sending the whole file
// only for the API to refuse it:
async function uploadFile(
  file: VueUploadItem,
  component: InstanceType<typeof VueUpload>
) {
  if (await adminContext.session.ensureUser()) {
    return component.uploadHtml5(file)
  } else {
    // Don't ask again for each of the files that wait for their turn:
    for (const other of component.files) {
      if (other.fileObject && !other.active && !other.success && !other.error) {
        component.update(other, { error: 'denied' })
      }
    }
    throw new Error('denied')
  }
}

function onInputFilter(newFile: any /*, oldFile, prevent */) {
  // `VueUpload` only creates the request when uploading, and has no setting
  // for its credentials:
  const xhr = newFile?.xhr
  if (
    uploadOptions.value?.withCredentials &&
    xhr &&
    !xhr.withCredentials
  ) {
    xhr.withCredentials = true
  }
}

async function onClickDownload(file: any, index: number) {
  try {
    const blob = await fetchBlob(
      adminContext.api,
      downloadUrls.value[index]!
    )
    downloadBlob(services, blob, file.name)
  } catch (error: any) {
    adminContext.notify({
      type: 'error',
      error,
      title: 'File Download Error',
      text: `Unable to download ${file.name}: ${error.message}`
    })
  }
}

// Paste only the files that the upload would accept, and only once:
function pasteFiles(data: Data) {
  const pastedFiles: any[] = data.files
  const isAccepted = (file: any) => isAcceptedFile(file, uploadLimits.value)
  const acceptedFiles = pastedFiles.filter(isAccepted)
  const rejectedFiles = pastedFiles.filter(file => !isAccepted(file))
  const keys = new Set(files.value.map(file => file.key))
  const newFiles = acceptedFiles
    .slice(0, multiple.value ? Infinity : 1)
    .filter(file => !keys.has(file.key))
  for (const file of newFiles) {
    addFile(clone(file))
  }
  if (newFiles.length > 0) {
    onChange()
  }
  if (rejectedFiles.length > 0) {
    adminContext.notify({
      type: 'warning',
      text: `Not accepted when pasting: ${
        rejectedFiles.map(file => file.name).join(', ')
      }`
    })
  }
}

function cancelUpload() {
  upload.value!.active = false
}

function onClickUpload(event: any) {
  const input = upload.value!.$el.querySelector('input')
  input.dispatchEvent(new event.constructor(event.type, event))
}
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-upload {
  // Positioned for `z-index`, to stay above the overlay of `DitoRoot` until it
  // faded out:
  position: relative;
  transition:
    filter $drag-overlay-duration,
    z-index 0s $drag-overlay-duration;

  &--drop-target {
    z-index: $z-index-drag-overlay + 1;
    filter: drop-shadow(0 4px 8px rgb(0, 0, 0, 0.25));
    transition: filter $drag-overlay-duration;
  }

  .dito-table {
    tr,
    .dito-table__buttons {
      vertical-align: middle;
    }
  }

  // Like inlined items, show the clipboard and drag buttons only on hover,
  // hidden but keeping their space so that the table doesn't shift:
  @media (hover: hover) {
    &:not(:hover, :focus-within) &__footer,
    tbody tr:not(:hover, :focus-within) {
      .dito-clipboard .dito-button,
      .dito-button--drag {
        visibility: hidden;
      }
    }
  }

  &__size,
  &__status {
    white-space: nowrap;
  }

  & &__input {
    // See `onClickUpload()` method for details.
    display: block;
    pointer-events: none;
  }

  &__footer {
    display: flex;
    justify-content: flex-end;
    align-items: center;
  }

  &__progress {
    flex: auto;
    margin-right: $form-spacing;
  }
}
</style>
