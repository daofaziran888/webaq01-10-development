// 工作台入口：按当前地址渲染概览或对应业务模块。
import { defineComponent, h } from 'vue'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import { route } from './index'

export default defineComponent({
  name: 'AppRouterView',
  setup() {
    return () => {
      const path = route.path
      if (path === '/') return h(Overview)
      const moduleKey = path.slice(1)
      return h(WorkbenchView, { moduleKey, key: path })
    }
  },
})
