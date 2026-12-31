import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'
import { viteStaticCopy } from 'vite-plugin-static-copy'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // Files PDF.js fetches when a PDF needs them: fonts, character maps, and image decoders
    viteStaticCopy({
      targets: [{
        src: 'node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm,iccs}/*',
        dest: 'pdfjs',
        rename: { stripBase: 2 }, // pdfjs/cmaps/..., without node_modules/pdfjs-dist
      }],
    }),
  ],
})
