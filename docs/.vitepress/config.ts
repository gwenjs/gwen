import { defineConfig } from 'vitepress'

const enSidebar = [
  {
    text: 'Getting Started',
    items: [
      { text: 'What is GWEN?', link: '/guide/what-is-gwen' },
      { text: 'Quick Start', link: '/guide/quick-start' },
      { text: 'Installation', link: '/guide/installation' },
      { text: 'Project Structure', link: '/guide/project-structure' },
      { text: 'Browser Support', link: '/guide/browser-support' },
      { text: 'Migration: config is data', link: '/guide/migration-config' },
    ],
  },
  {
    text: 'Essentials',
    items: [
      { text: 'Architecture', link: '/essentials/architecture' },
      { text: 'The Engine', link: '/essentials/engine' },
      { text: 'Components', link: '/essentials/components' },
      { text: 'Systems', link: '/essentials/systems' },
      { text: 'Actors', link: '/essentials/actors' },
      { text: 'Prefabs', link: '/essentials/prefabs' },
      { text: 'Scenes', link: '/essentials/scenes' },
      { text: 'Shared State', link: '/essentials/shared-state' },
      { text: 'Save and load', link: '/essentials/save-and-load' },
      { text: 'Scene Navigation', link: '/essentials/scene-navigation' },
      { text: 'Time and Pause', link: '/essentials/time-and-pause' },
      { text: 'Layouts', link: '/essentials/layouts' },
      { text: 'Zones', link: '/essentials/zones' },
      { text: 'Hooks', link: '/essentials/hooks' },
    ],
  },
  {
    text: 'Going Further',
    items: [
      { text: 'Hooks & Events', link: '/advanced/hooks' },
      { text: 'Tween & Animation', link: '/advanced/tween' },
      { text: 'Error Bus', link: '/advanced/error-bus' },
      { text: 'Debug Mode', link: '/advanced/debug-mode' },
      { text: 'Actor Leak Detection', link: '/advanced/actor-leak-detection' },
      { text: 'Actor Pool', link: '/advanced/actor-pool' },
      { text: 'Nested Actor Deps', link: '/advanced/nested-actor-deps' },
      { text: 'Extending Vite', link: '/advanced/vite-config' },
      { text: 'Async Context', link: '/advanced/async-context' },
      { text: 'Build Pipeline', link: '/advanced/build-pipeline' },
      { text: 'Build Flags', link: '/advanced/build-flags' },
    ],
  },
  {
    text: 'Rendering',
    items: [
      { text: 'Viewports', link: '/rendering/viewports' },
      { text: 'Screen Info', link: '/rendering/screen' },
    ],
  },
  {
    text: 'Physics',
    items: [
      { text: 'Physics 2D Composables', link: '/physics/physics2d-composables' },
      { text: 'Physics 3D Composables', link: '/physics/physics3d-composables' },
      { text: 'Character Controller', link: '/physics/character-controller' },
    ],
  },
  {
    text: 'Kit — Extending GWEN',
    items: [
      { text: 'Plugin System', link: '/kit/overview' },
      { text: 'Writing a Custom Plugin', link: '/kit/custom-plugin' },
      { text: 'Writing a Custom Module', link: '/kit/custom-module' },
      { text: 'Writing a Custom Renderer', link: '/kit/custom-renderer' },
      { text: 'Composing Plugins', link: '/kit/composing' },
      { text: 'Extending a Plugin', link: '/kit/extending-a-plugin' },
      { text: 'Source Transforms', link: '/kit/source-transforms' },
      { text: 'Plugin Conformance', link: '/kit/plugin-conformance' },
      { text: 'Moving a Plugin Off the Core', link: '/kit/leaving-core' },
    ],
  },
  {
    text: 'API Reference',
    items: [
      { text: '@gwenjs/core', link: '/api/core' },
      { text: '@gwenjs/core/bridge', link: '/api/core-bridge' },
      { text: '@gwenjs/core/testing', link: '/api/core-testing' },
      { text: '@gwenjs/app', link: '/api/app' },
      { text: '@gwenjs/kit', link: '/api/kit' },
      { text: '@gwenjs/math', link: '/api/math' },
      { text: '@gwenjs/schema', link: '/api/schema' },
      { text: '#gwen/visual', link: '/api/visual' },
      { text: '@gwenjs/physics2d', link: '/api/physics2d' },
      { text: '@gwenjs/physics-core', link: '/api/physics-core' },
      { text: '@gwenjs/physics3d', link: '/api/physics3d' },
      { text: '@gwenjs/physics3d-fracture', link: '/api/physics3d-fracture' },
      { text: '@gwenjs/renderer-core', link: '/api/renderer-core' },
      { text: '@gwenjs/camera-core', link: '/api/camera-core' },
      { text: '@gwenjs/assets', link: '/api/assets' },
      { text: '@gwenjs/audio', link: '/api/audio' },
      { text: '@gwenjs/renderer-three', link: '/api/renderer-three' },
      { text: '@gwenjs/vite', link: '/api/vite' },
      { text: 'Errors', link: '/api/errors' },
    ],
  },
]

const frSidebar = [
  {
    text: 'Démarrage',
    items: [
      { text: "Qu'est-ce que GWEN ?", link: '/fr/guide/what-is-gwen' },
      { text: 'Démarrage rapide', link: '/fr/guide/quick-start' },
      { text: 'Installation', link: '/fr/guide/installation' },
      { text: 'Structure du projet', link: '/fr/guide/project-structure' },
      { text: 'Support navigateur', link: '/fr/guide/browser-support' },
      { text: 'Migration : config en données', link: '/fr/guide/migration-config' },
    ],
  },
  {
    text: 'Fondamentaux',
    items: [
      { text: 'Architecture', link: '/fr/essentials/architecture' },
      { text: 'Le moteur', link: '/fr/essentials/engine' },
      { text: 'Composants', link: '/fr/essentials/components' },
      { text: 'Systèmes', link: '/fr/essentials/systems' },
      { text: 'Acteurs', link: '/fr/essentials/actors' },
      { text: 'Prefabs', link: '/fr/essentials/prefabs' },
      { text: 'Scènes', link: '/fr/essentials/scenes' },
      { text: 'État partagé', link: '/fr/essentials/shared-state' },
      { text: 'Sauvegarde', link: '/fr/essentials/save-and-load' },
      { text: 'Navigation entre scènes', link: '/fr/essentials/scene-navigation' },
      { text: 'Temps et pause', link: '/fr/essentials/time-and-pause' },
      { text: 'Layouts', link: '/fr/essentials/layouts' },
      { text: 'Zones', link: '/fr/essentials/zones' },
      { text: 'Hooks', link: '/fr/essentials/hooks' },
    ],
  },
  {
    text: 'Aller plus loin',
    items: [
      { text: 'Hooks et événements', link: '/fr/advanced/hooks' },
      { text: 'Tween & Animation', link: '/fr/advanced/tween' },
      { text: "Bus d'erreurs", link: '/fr/advanced/error-bus' },
      { text: 'Mode debug', link: '/fr/advanced/debug-mode' },
      { text: 'Détection de leaks d\'acteurs', link: '/fr/advanced/actor-leak-detection' },
      { text: 'Pool d\'acteurs', link: '/fr/advanced/actor-pool' },
      { text: 'Dépendances d\'acteurs imbriqués', link: '/fr/advanced/nested-actor-deps' },
      { text: 'Étendre Vite', link: '/fr/advanced/vite-config' },
      { text: 'Contexte asynchrone', link: '/fr/advanced/async-context' },
      { text: 'Pipeline de build', link: '/fr/advanced/build-pipeline' },
      { text: 'Flags de build', link: '/fr/advanced/build-flags' },
    ],
  },
  {
    text: 'Rendu',
    items: [
      { text: 'Viewports', link: '/fr/rendering/viewports' },
      { text: 'Infos Écran', link: '/fr/rendering/screen' },
    ],
  },
  {
    text: 'Physique',
    items: [
      { text: 'Composables Physics 2D', link: '/fr/physics/physics2d-composables' },
      { text: 'Composables Physics 3D', link: '/fr/physics/physics3d-composables' },
      { text: 'Contrôleur de personnage', link: '/fr/physics/character-controller' },
    ],
  },
  {
    text: 'Kit — Étendre GWEN',
    items: [
      { text: 'Système de plugins', link: '/fr/kit/overview' },
      { text: 'Créer un plugin', link: '/fr/kit/custom-plugin' },
      { text: 'Créer un module', link: '/fr/kit/custom-module' },
      { text: 'Créer un renderer', link: '/fr/kit/custom-renderer' },
      { text: 'Composer des plugins', link: '/fr/kit/composing' },
      { text: 'Étendre un plugin', link: '/fr/kit/extending-a-plugin' },
      { text: 'Transformations de source', link: '/fr/kit/source-transforms' },
      { text: 'Conformité des plugins', link: '/fr/kit/plugin-conformance' },
      { text: 'Sortir un plugin du core', link: '/fr/kit/leaving-core' },
    ],
  },
  {
    text: 'Référence API',
    items: [
      { text: '@gwenjs/core', link: '/fr/api/core' },
      { text: '@gwenjs/core/bridge', link: '/fr/api/core-bridge' },
      { text: '@gwenjs/core/testing', link: '/fr/api/core-testing' },
      { text: '@gwenjs/app', link: '/fr/api/app' },
      { text: '@gwenjs/kit', link: '/fr/api/kit' },
      { text: '@gwenjs/math', link: '/fr/api/math' },
      { text: '@gwenjs/schema', link: '/fr/api/schema' },
      { text: '#gwen/visual', link: '/fr/api/visual' },
      { text: '@gwenjs/physics2d', link: '/fr/api/physics2d' },
      { text: '@gwenjs/physics-core', link: '/fr/api/physics-core' },
      { text: '@gwenjs/physics3d', link: '/fr/api/physics3d' },
      { text: '@gwenjs/physics3d-fracture', link: '/fr/api/physics3d-fracture' },
      { text: '@gwenjs/renderer-core', link: '/fr/api/renderer-core' },
      { text: '@gwenjs/camera-core', link: '/fr/api/camera-core' },
      { text: '@gwenjs/assets', link: '/fr/api/assets' },
      { text: '@gwenjs/audio', link: '/fr/api/audio' },
      { text: '@gwenjs/renderer-three', link: '/fr/api/renderer-three' },
      { text: '@gwenjs/vite', link: '/fr/api/vite' },
      { text: 'Erreurs', link: '/fr/api/errors' },
    ],
  },
]

export default defineConfig({
  base: '/gwen/',
  cleanUrls: true,
  ignoreDeadLinks: [],

  locales: {
    root: {
      label: 'English',
      lang: 'en-US',
      title: 'GWEN',
      description: 'Composable web game engine — TypeScript DX, Rust/WASM performance.',
      themeConfig: {
        nav: [
          { text: 'Guide', link: '/guide/what-is-gwen' },
          { text: 'API', link: '/api/core' },
        ],
        sidebar: enSidebar,
      },
    },
    fr: {
      label: 'Français',
      lang: 'fr-FR',
      title: 'GWEN',
      description: 'Moteur de jeu web composable — DX TypeScript, performance Rust/WASM.',
      themeConfig: {
        nav: [
          { text: 'Guide', link: '/fr/guide/what-is-gwen' },
          { text: 'API', link: '/fr/api/core' },
        ],
        sidebar: frSidebar,
      },
    },
  },

  themeConfig: {
    outline: 'deep',
    search: { provider: 'local' },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/gwenjs/gwen' },
    ],
  },
})
