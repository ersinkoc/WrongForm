# ADR 0909 — Betikli form belgesinde WebAssembly çalıştır

Durum: Kabul edildi

## Bağlam

Betik bağdaştırıcısı QuickJS-WASM kullanır. Kurulumun mevcut belge CSP'si tarayıcıda WebAssembly derlemesini engeller. Bkz. [MDN script-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src#unsafe_webassembly_execution).

## Karar

Sürüm denetimiyle açık betik kilidi doğrulanan yayımlanmış form belgesinde `script-src` listesine `wasm-unsafe-eval` eklenir. İzin yalnız WebAssembly derleme ve çalıştırmayı kapsar. Diğer belge ve API yanıtları mevcut genel güvenlik politikasını izler.

## Sonuçlar

Betikli form güvenlik politikası ve QuickJS, gerçek Chromium testiyle doğrulanır. Genel hesap ve yönetim belgelerinin politika kapsamı korunur.
