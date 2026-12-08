# ADR 0909 — Betikli form belgesinde WebAssembly çalıştır

Durum: Önerildi

## Bağlam

Betik bağdaştırıcısı QuickJS-WASM kullanır. Kurulumun mevcut belge CSP'si tarayıcıda WebAssembly derlemesini engeller. Bkz. [MDN script-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src#unsafe_webassembly_execution).

## Karar

Sürüm denetimiyle açık betik kilidi doğrulanan yayımlanmış form belgesinde `script-src` listesine `wasm-unsafe-eval` eklenmesi önerilir. İzin yalnız WebAssembly derleme ve çalıştırmayı kapsar. Diğer belge ve API yanıtları mevcut genel güvenlik politikasını izler.

## Sonuçlar

Onaydan sonra betikli form güvenlik politikası ile gerçek Chromium testi birlikte doğrulanabilir. Genel hesap ve yönetim belgelerinin politika kapsamı korunur.
