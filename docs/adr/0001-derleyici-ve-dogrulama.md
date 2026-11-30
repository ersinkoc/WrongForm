# 0001 — Derleyici ve doğrulama

Durum: Kabul edildi

## Bağlam

TypeScript 7.0.2 kararlı sürümü klasik JavaScript derleyici API'sini sunmuyor. CodeGuardian 1.0.2 bu API ile AST oluşturuyor. typescript-eslint 8.74.0, kararlı JavaScript derleyici eş bağımlılığı için `<6.1.0` belirtiyor.

## Karar

Tip denetimi TypeScript 7.0.2 ile yapılır. JavaScript derleyici API'sini çağıran araçlar TypeScript 6.0.3 kullanır. Vitest'te izomorfik testler Node ve Playwright Chromium projelerine dahil edilir.

## Sonuçlar

Her iki TypeScript sürümü lockfile'da tutulur. Araçlar kararlı TypeScript 7 API'sini desteklediğinde klasik bağımlılık kaldırılır.

CodeGuardian 1.0.2 programatik `tsconfig` seçeneğini okumuyor. Doğrulayıcı desteklenen `package.json#codeguardian` ayarını kullanır. Programatik seçeneğin okunması pakete eklenecek.
