export default [
  {
    ignores: ['node_modules/**', 'dist/**', '_site/**', 'index.html', 'sw.js']
  },
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        window: 'readonly',
        document: 'readonly',
        localStorage: 'readonly',
        location: 'readonly',
        history: 'readonly',
        navigator: 'readonly',
        console: 'readonly',
        crypto: 'readonly',
        Blob: 'readonly',
        URL: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        ResizeObserver: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        btoa: 'readonly',
        atob: 'readonly'
      }
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-undef': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
      'eqeqeq': ['warn', 'smart'],
      'no-var': 'error'
    }
  },
  {
    files: ['src/views/**/*.js'],
    languageOptions: {
      globals: {
        $: 'readonly',
        S: 'readonly',
        Store: 'readonly',
        prod: 'readonly',
        drk: 'readonly',
        stockOf: 'readonly',
        stockOfDrinks: 'readonly',
        calcSale: 'readonly',
        render: 'readonly',
        go: 'readonly',
        toast: 'readonly',
        lsGet: 'readonly',
        lsSet: 'readonly',
        armDelete: 'readonly',
        kpi: 'readonly',
        flushSyncQueue: 'readonly',
        saveSyncQueue: 'readonly',
        setPill: 'readonly',
        defaultOutlet: 'readonly',
        allowedOutletList: 'readonly',
        activeOutletsList: 'readonly',
        fmtAt: 'readonly',
        pendingItems: 'readonly',
        importEntry: 'readonly',
        sbLoadOwnerData: 'readonly',
        saveFile: 'readonly',
        staffCfg: 'readonly',
        setStaffCfg: 'readonly',
        buildStaffFile: 'readonly',
        ownerUpdateText: 'readonly',
        importCodes: 'readonly',
        newKey: 'readonly',
        draftToSale: 'readonly',
        loadPosIntoStaffSales: 'readonly',
        PROFILE_COLS: 'readonly',
        isDupSale: 'readonly',
        activeOutletsList: 'readonly',
        sbRefreshStaffProfile: 'readonly',
        sbStaffStockMap: 'readonly',
        staffPendingPosIds: 'readonly'
      }
    }
  },
  {
    files: ['scripts/**/*.mjs', 'tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly'
      }
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-undef': 'error',
      'no-var': 'error'
    }
  }
];
