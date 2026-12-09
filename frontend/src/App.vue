<template>
  <div class="app-shell">
    <aside class="app-side">
      <h1 class="app-title">环境监测记录</h1>
      <nav class="nav-list">
        <a
          v-for="item in NAV_ITEMS"
          :key="item.path"
          :href="item.path"
          class="nav-item"
          :class="{ active: route.path === item.path }"
          @click.prevent="go(item.path)"
        >
          {{ item.label }}
        </a>
      </nav>
    </aside>
    <main class="app-main">
      <header class="app-head">
        <span class="head-desc">登记流域监测点位与水质分析数据，管理样品流转与超标报警，生成监测月报。</span>
      </header>
      <AppRouterView />
    </main>
  </div>
</template>

<script setup lang="ts">
import AppRouterView from '@/router/view'
import { NAV_ITEMS, go, route } from '@/router'
</script>
