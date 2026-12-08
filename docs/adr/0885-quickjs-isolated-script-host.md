# ADR 0885 — İzole QuickJS-WASM adaptörü

Durum: Kabul edildi

## Bağlam

Tenant script'leri aynı JavaScript davranışını tarayıcı ve sunucuda ister. Çekirdek paketlerin runtime bağımlılığı sınırı QuickJS-WASM'ı ayrı bir adaptöre yerleştirir.

## Karar

Bağımsız adaptör `quickjs-emscripten` ile çalışır. Her değerlendirme 16 MiB bellek ve 50 ms çalışma süresiyle yeni VM açar. Konuk yalnız kaynak, JSON girdi ve saf yardımcıları görür. Modül yükleyici kurulmaz. Dış ağ, zaman, rastgele değer ve dinamik kod üretimi konukta kapalıdır.

## Sonuçlar

Node ve Chromium aynı WASM uygulamasını kullanabilir. Çekirdek bağımlılıkları ve mevcut form çalıştırma yolları etkilenmez. Bu adımda tenant script'i yönetimi bir giriş sayfası üzerinden açılmaz.
