import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Vercel sets VERCEL_GIT_COMMIT_SHA during its builds.
export default defineConfig({
  plugins: [react()],
  define: {
    __COMMIT__: JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA ?? 'local').slice(0, 7)),
  },
})
