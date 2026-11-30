# 0054 — Eklenti paketleme girdileri ve çıktıları

Durum: Kabul edildi

## Bağlam

Eklenti build'i kaynak TypeScript manifestini değerlendirir ve kernel'in doğruladığı tek dosyalık dağıtım girişleri üretir.

## Karar

Mevcut araç zincirinin esbuild sürümüyle her girişi bağımsız ESM olarak derle. Import map modüllerini harici bırak. Paketleme bütün bundle'ları bellekte hazırladıktan sonra dağıtım dizininde tek yazıcı kilidi alır ve manifesti en son yayınlar. `check` kaynak bildirimi ve dağıtım SRI'larını eşleştirip doğrulanmış girişleri geçici bir kopyadan çalıştırır.

Bundle ve manifest geçici dosyaları doğrudan `dist` içinde açılır. Böylece dosya taşıma aynı dosya sisteminde kalır. Linux'taki Turborepo izleyicisi kısa ömürlü çıktı dizinini açarken yarışa girebildiği için hazırlık yalnız dosya olayları üretir. [Turborepo dosya izleyicisi](https://github.com/vercel/turborepo/blob/v2.11.13/crates/turborepo-filewatch/src/lib.rs#L1076-L1106)

## Sonuçlar

Dağıtım manifesti kendi sunucu girişiyle runtime konfigürasyon şemasını taşır. İstemci giriş başına tek JavaScript dosyası sunulur. Başarısız derleme önceki dağıtımı korur.
