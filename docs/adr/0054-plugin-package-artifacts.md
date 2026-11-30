# 0054 — Eklenti paketleme girdileri ve çıktıları

Durum: Kabul edildi

## Bağlam

Eklenti build'i kaynak TypeScript manifestini değerlendirir ve kernel'in doğruladığı tek dosyalık dağıtım girişleri üretir.

## Karar

Mevcut araç zincirinin esbuild sürümüyle her girişi bağımsız ESM olarak derle. Import map modüllerini harici bırak. Paketleme bütün bundle'ları bellekte hazırladıktan sonra dağıtım dizininde tek yazıcı kilidi alır ve manifesti en son yayınlar. `check` kaynak bildirimi ve dağıtım SRI'larını eşleştirip doğrulanmış girişleri geçici bir kopyadan çalıştırır.

## Sonuçlar

Dağıtım manifesti kendi sunucu girişiyle runtime konfigürasyon şemasını taşır. İstemci giriş başına tek JavaScript dosyası sunulur. Başarısız derleme önceki dağıtımı korur.
