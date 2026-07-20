import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
    test: {
        alias: {
            "@": path.resolve(__dirname, "./src")
        },
        // __MACOSX/ is a leftover zip-extraction artifact (AppleDouble metadata
        // files), not part of the app — exclude it alongside vitest's defaults.
        exclude: ["**/node_modules/**", "**/.next/**", "**/__MACOSX/**"]
    }
});
