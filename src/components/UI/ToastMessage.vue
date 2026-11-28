<script setup lang="ts">
import { ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  message: string
  kind?: 'hint' | 'notice' | 'error'
  dismissible?: boolean
}>(), { kind: 'notice', dismissible: false })
const emit = defineEmits<{ dismiss: [] }>()
const dismissed = ref(false)

watch(() => props.message, () => { dismissed.value = false })

function dismiss() {
  dismissed.value = true
  emit('dismiss')
}
</script>

<template>
  <Teleport to="#toast-region">
    <div v-if="!dismissed" class="toast" :class="[`toast--${kind}`, { 'toast--dismissible': dismissible }]"
      @click="dismissible && dismiss()">
      <span :role="kind === 'error' ? 'alert' : 'status'">{{ message }}</span>
      <slot />
      <button v-if="dismissible" type="button" class="toast-dismiss" aria-label="Dismiss notification" @click.stop="dismiss">×</button>
    </div>
  </Teleport>
</template>
