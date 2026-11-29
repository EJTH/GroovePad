<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'

const props = defineProps<{ title: string; suspended?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)

function syncModal() {
  const element = dialog.value
  if (!element) return
  if (props.suspended) {
    if (element.open) element.close()
  } else if (!element.open) element.showModal()
}
function handleClose() {
  if (!props.suspended && !dialog.value?.open) emit('close')
}
onMounted(syncModal)
watch(() => props.suspended, syncModal, { flush: 'post' })
</script>

<template>
  <dialog ref="dialog" class="settings-dialog" :aria-label="title" @close="handleClose"
    @cancel.prevent="emit('close')" @click.self="emit('close')">
    <header class="dialog-header">
      <h2>{{ title }}</h2>
      <div class="dialog-header-actions">
        <slot name="header-actions" />
        <button type="button" class="dialog-close" aria-label="Close" @click="emit('close')">×</button>
      </div>
    </header>
    <div class="dialog-body">
      <slot />
    </div>
  </dialog>
</template>
