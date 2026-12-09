<template lang="pug">
.dito-clipboard.dito-buttons.dito-buttons--round(
  v-if="clipboard"
)
  //- Idle clipboards keep only their space, with placeholders:
  template(
    v-if="idle"
  )
    span.dito-button.dito-button--placeholder.dito-button--copy
    span.dito-button.dito-button--placeholder.dito-button--paste
    span.dito-button.dito-button--placeholder.dito-button--interchange(
      v-if="interchange"
    )
  template(
    v-else
  )
    input(
      v-if="interchange"
      ref="input"
      type="file"
      accept=".zip"
      hidden
      @change="onSelectFile"
    )
    DitoButton.dito-button--copy(
      :title="title ? `Copy '${title}'` : 'Copy Data'"
      :disabled="!hasData"
      @click="onCopy"
    )
    DitoButton.dito-button--paste(
      :title="title ? `Paste '${title}'` : 'Paste Data'"
      :disabled="!isPasteEnabled"
      @click="onPaste"
    )
    DitoMenuButton.dito-button--interchange(
      v-if="interchange"
      title="Download or Upload Data"
      :items="interchangeItems"
      align="end"
      attached
      @select="onSelectInterchangeItem"
    )
</template>

<script>
import { computed, onMounted, useTemplateRef } from 'vue'
import { isObject, isFunction, clone } from '@ditojs/utils'
import { DitoButton, DitoMenuButton } from '@ditojs/ui/src'
import { useServices } from '../composables/useSchemaContext.ts'
import {
  createClipboardData,
  matchClipboardData,
  getClipboardData,
  hasClipboardData,
  copyClipboardData,
  readClipboardData,
  watchClipboardData
} from '../utils/clipboard.ts'
import {
  createInterchangeZip,
  readInterchangeData,
  uploadInterchangeFiles
} from '../utils/interchange.ts'
import { downloadBlob } from '../utils/services.ts'

export default {
  components: { DitoButton, DitoMenuButton },
  emits: ['paste'],

  props: {
    clipboard: { type: [Boolean, Object], required: true },
    // The name that marks copies, which pastes need to match:
    name: { type: String, default: null },
    // The type of data other than the data of forms, e.g. 'upload':
    type: { type: String, default: undefined },
    // The text to name downloads after, or else `name`:
    label: { type: String, default: null },
    // The name of what the buttons copy and paste in their titles, e.g. a tab:
    title: { type: String, default: null },
    hasData: { type: Boolean, required: true },
    // A function, to only serialize the data when copying:
    getData: { type: Function, required: true },
    // The upload fields in the data, for `interchange` to find their files:
    getUploadEntries: { type: Function, required: true },
    // For the `copy()` and `paste()` callbacks of `clipboard`:
    createContext: { type: Function, required: true },
    disabled: { type: Boolean, default: false },
    // Render the buttons as placeholders, in idle items:
    idle: { type: Boolean, default: false }
  },

  setup(props, { emit }) {
    const services = useServices()
    const { adminContext } = services
    const input = useTemplateRef('input')

    // Notifications log their error too:
    const notifyError = (error, {
      title = 'Clipboard Error',
      text = error.message
    } = {}) => {
      adminContext.notify({ type: 'error', error, title, text })
    }

    const clipboardOptions = computed(() =>
      isObject(props.clipboard) ? props.clipboard : {}
    )

    const getCopyData = async () => {
      const { copy } = clipboardOptions.value
      const data = await props.getData()
      return (
        data && (
          copy
            ? copy(props.createContext({ clipboardData: data }))
            : clone(data)
        )
      )
    }

    const pasteData = data => {
      const { paste } = clipboardOptions.value
      const pastedData = paste
        ? paste(props.createContext({ clipboardData: data }))
        : data
      if (pastedData) {
        emit('paste', pastedData)
      }
    }

    const downloadData = async () => {
      try {
        const { name } = props
        const clipboardData = createClipboardData(
          name,
          await getCopyData(),
          props.type
        )
        const zip = await createInterchangeZip(
          services,
          clipboardData,
          props.getUploadEntries(clipboardData)
        )
        const { filename } = isObject(clipboardOptions.value.interchange)
          ? clipboardOptions.value.interchange
          : {}
        const label = isFunction(filename)
          ? await filename(props.createContext({ clipboardData }))
          : filename
        downloadBlob(
          services,
          new Blob([zip], { type: 'application/zip' }),
          `${getFileName(label || props.label || name || 'data')}.zip`
        )
      } catch (error) {
        notifyError(error, { title: 'Download Error' })
      }
    }

    onMounted(watchClipboardData)

    return {
      interchange: computed(() => !!clipboardOptions.value.interchange),

      isPasteEnabled: computed(
        () => !props.disabled && hasClipboardData(props.name, props.type)
      ),

      interchangeItems: computed(() => [
        {
          value: 'download',
          label: 'Download',
          icon: 'archive-download',
          disabled: !props.hasData
        },
        {
          value: 'upload',
          label: 'Upload',
          icon: 'archive-upload',
          disabled: props.disabled
        }
      ]),

      async onCopy() {
        try {
          await copyClipboardData(
            props.name,
            await getCopyData(),
            props.type
          )
        } catch (error) {
          notifyError(error)
        }
      },

      async onPaste() {
        try {
          await readClipboardData()
        } catch (error) {
          if (error.name === 'SyntaxError') {
            notifyError(error, {
              text: [
                'The data in the clipboard appears to be malformed:',
                error.message
              ]
            })
            return
          }
          // Fall back to the data copied inside the admin.
          console.error(error, error.name, error.message)
        }
        try {
          const data = getClipboardData(props.name, props.type)
          if (data) {
            pasteData(data)
          }
        } catch (error) {
          notifyError(error)
        }
      },

      onSelectInterchangeItem({ value }) {
        if (value === 'download') {
          downloadData()
        } else {
          input.value.click()
        }
      },

      // Upload the files first, then paste the data like the clipboard's:
      async onSelectFile() {
        const [file] = input.value.files
        // Let the same file be selected again:
        input.value.value = ''
        try {
          const zip = new Uint8Array(await file.arrayBuffer())
          const data = matchClipboardData(
            await readInterchangeData(zip),
            props.name,
            props.type
          )
          if (data) {
            const rejectedNames = await uploadInterchangeFiles(
              services,
              zip,
              props.getUploadEntries(data)
            )
            if (rejectedNames.length > 0) {
              adminContext.notify({
                type: 'warning',
                text: `Not accepted when uploading: ${rejectedNames.join(', ')}`
              })
            }
            pasteData(data)
          } else {
            adminContext.notify({
              type: 'error',
              title: 'Upload Error',
              text: `The file doesn't contain data of '${props.name}'.`
            })
          }
        } catch (error) {
          notifyError(error, { title: 'Upload Error' })
        }
      }
    }
  }
}

// Drop the quotes that `getItemLabel()` adds after form labels, a `.zip` that
// `filename` may include, and characters that file systems reject:
function getFileName(label) {
  return label
    .replace(/ '(.*)'$/, ' $1')
    .replace(/\.zip$/i, '')
    .replace(/[\s/\\:*?"<>|\p{Cc}]+/gu, ' ')
    .trim()
}
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-clipboard {
  display: flex;
  // Join the buttons into one group:
  gap: 0;

  .dito-button {
    // Round like a button, not a pill:
    border-radius: 2 * $border-radius;

    &:disabled {
      // Keep the group solid, e.g. on the header's background, and only dim
      // the icon:
      opacity: 1;

      &::before {
        opacity: 0.4;
      }
    }

    &--copy {
      // The rounded corner takes up room, so balance the icon with more:
      padding-left: $button-round-padding-hor + 0.25em;
    }

    &--copy,
    &--paste:not(:last-child) {
      border-top-right-radius: 0;
      border-bottom-right-radius: 0;
    }

    &--paste,
    &--interchange {
      border-top-left-radius: 0;
      border-bottom-left-radius: 0;

      &:not(:focus) {
        // Show only one border between the buttons:
        border-left-color: transparent;
      }
    }

    &--interchange:empty::before {
      @extend %icon--chevron;

      transform: rotate(90deg);
    }
  }

  &--header#{&} {
    // Centered in the header, unlike the tabs, which sit on the page:
    align-self: center;

    .dito-button {
      // Keep the buttons joined, which `DitoHeader` spaces apart:
      margin: 0;
    }
  }
}
</style>
