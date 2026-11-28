<script setup lang="ts">
import type { PresetCategory, PresetSort, PresetSortDirection } from '../gridPresets'

defineProps<{ search: string; category: PresetCategory; sort: PresetSort; direction: PresetSortDirection }>()
const emit = defineEmits<{ 'update:search': [value: string]; 'update:category': [value: PresetCategory];
  'update:sort': [value: PresetSort]; 'update:direction': [value: PresetSortDirection] }>()
</script>

<template>
  <div class="preset-filters">
    <label>Search
      <input type="search" :value="search" placeholder="Search" @input="emit('update:search', ($event.target as HTMLInputElement).value)">
    </label>
    <label>Category
      <select :value="category" @change="emit('update:category', ($event.target as HTMLSelectElement).value as PresetCategory)">
        <option value="all">All</option>
        <option value="fx">FX (Effects)</option>
        <option value="inst">INST (Instruments)</option>
        <option value="other">Other</option>
      </select>
    </label>
    <label>Sort
      <select :value="sort" @change="emit('update:sort', ($event.target as HTMLSelectElement).value as PresetSort)">
        <option value="name">Name</option>
        <option value="factory">Factory</option>
        <option value="user">User</option>
      </select>
    </label>
    <button type="button" class="preset-icon-button preset-sort-direction"
      :aria-label="direction === 'asc' ? 'Sort descending' : 'Sort ascending'"
      :title="direction === 'asc' ? 'Sort descending' : 'Sort ascending'"
      @click="emit('update:direction', direction === 'asc' ? 'desc' : 'asc')">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path v-if="direction === 'asc'" d="M12 20V4M7 9l5-5 5 5" />
        <path v-else d="M12 4v16M7 15l5 5 5-5" />
      </svg>
    </button>
  </div>
</template>
