# ADR 0427 — OpenAPI’den TypeScript istemci tipleri

Durum: Kabul edildi

## Bağlam

Kurulumun OpenAPI belgesi etkin HTTP sözleşmesini taşır. Entegrasyonlar, sürüm ve uç değişikliklerini aynı belgeden derleme sırasında takip edebilmelidir.

## Karar

`pnpm sdk:types <openapi.json> <output.d.ts>` yerel bir OpenAPI 3.1 JSON belgesini okur. Her metot ve yol `OpenApiPaths`, her işlem kimliği `OpenApiOperations`, bileşen şemaları `OpenApiComponents` içinde bulunur. İşlemler parametre konumlarını, medya türlerini, HTTP durumlarını ve belgelenen yanıt başlıklarını korur.

Nesne anahtarları sözlük sırasındadır ve çıktı zaman damgası içermez. Şemadaki yerel JSON Pointer referansları özyinelemeyi destekler. Yapısal tiplerin dışında kalan uzunluk, desen ve benzeri doğrulamalar uygulamanın Vld sözleşmesinde uygulanır.

## Sonuçlar

Entegratör kurulumdan aldığı tek sözleşmeyle form, yanıt ve webhook işlemlerini tip denetimine alabilir. Komut yerel geliştirme aracı olarak çalışır ve ürettiği deklarasyon tarayıcıya kod eklemez.
