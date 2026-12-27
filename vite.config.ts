import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { readFileSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string }

/**
 * حذف فایل‌های خام/قدیمیِ غیرضروری از خروجی بیلد (dist/) بدون دست‌زدن به public/content/:
 * - dist/content/units (۱۳.۹ مگابایت؛ فقط توسط اسکریپت‌های آفلاین ادغام و اعتبارسنجی استفاده می‌شود)
 * - dist/content/qasas_full_seed.json (۳۹۳ کیلوبایت؛ دادهٔ قدیمی منسوخ)
 */
function excludeUnusedContentPlugin(): Plugin {
  return {
    name: 'exclude-unused-content',
    apply: 'build',
    closeBundle() {
      rmSync(resolve(rootDir, 'dist', 'content', 'units'), { recursive: true, force: true })
      rmSync(resolve(rootDir, 'dist', 'content', 'qasas_full_seed.json'), { force: true })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), excludeUnusedContentPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
})
