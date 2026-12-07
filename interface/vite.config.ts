import tailwindcss from "@tailwindcss/vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vitejs.dev/config/
export default defineConfig({
  // Relative asset URLs: the bundle works at any mount point, the domain root or a
  // project path such as ickb.github.io/stack/. The app has no client-side routes.
  base: "./",
  server: { host: true },
  // The React Compiler runs natively in the plugin over the app's JSX and TSX modules.
  plugins: [tailwindcss(), react({ compiler: true }), basicSsl()],
  optimizeDeps: {
    exclude: ["@ickb/sdk"],
  },
});
