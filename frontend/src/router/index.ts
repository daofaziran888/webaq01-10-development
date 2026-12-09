// 轻量路由：只处理「概览 / 某个模块」两种地址，改用 history 导航，避免把整包 vue-router 打进首载脚本。
import { reactive } from 'vue'

export type RouteState = { path: string }

export const route: RouteState = reactive({ path: '' })

const MODULE_KEYS = [
  'station', 'water', 'noise', 'air', 'soil', 'patrol', 'device', 'lab',
  'photo', 'flow', 'plankton', 'sediment', 'alert', 'transfer', 'calibration',
  'monthly', 'handover', 'audit',
]

function normalize(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/') return '/'
  const key = path.slice(1).split('/')[0]
  return MODULE_KEYS.includes(key) ? `/${key}` : '/'
}

export function currentPath(): string {
  if (typeof window === 'undefined') return '/'
  return normalize(window.location.pathname)
}

export function go(path: string): void {
  const target = normalize(path)
  if (typeof window !== 'undefined' && target !== window.location.pathname) {
    window.history.pushState({}, '', target)
  }
  route.path = target
}

export function startRouter(): void {
  route.path = currentPath()
  if (typeof window !== 'undefined') {
    window.addEventListener('popstate', () => {
      route.path = currentPath()
    })
  }
}

export const NAV_ITEMS = [
  { label: '运营概览', path: '/' },
  { label: '监测站点', path: '/station' },
  { label: '水质记录', path: '/water' },
  { label: '噪声监测', path: '/noise' },
  { label: '气体分析', path: '/air' },
  { label: '土壤检测', path: '/soil' },
  { label: '巡查路径', path: '/patrol' },
  { label: '监测设备', path: '/device' },
  { label: '分析报告', path: '/lab' },
  { label: '现场照片', path: '/photo' },
  { label: '流量测定', path: '/flow' },
  { label: '浮游生物', path: '/plankton' },
  { label: '底泥记录', path: '/sediment' },
  { label: '超标报警', path: '/alert' },
  { label: '样品流转', path: '/transfer' },
  { label: '标样核查', path: '/calibration' },
  { label: '监测月报', path: '/monthly' },
  { label: '班次交班', path: '/handover' },
  { label: '数据审核', path: '/audit' },
]
