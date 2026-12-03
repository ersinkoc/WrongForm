# ADR 0426 — OpenAPI içindeki özyinelemeli JSON şemaları

Durum: Kabul edildi

## Bağlam

Vld 3.3.3, `v.json()` için dizi elemanı ve nesne değerinde `$ref: "#"` üretir. Bu çıktı OpenAPI'ye gömülünce referans belge köküne gider. İç içe kullanımda Vld, JSON birleşimine ayrı bir kaynak kimliği de vermez. Vld ayrıca kimi özyinelemeli tanımlarda demetleri eski JSON Schema anahtarlarıyla dışa aktarır.

## Karar

OpenAPI adaptörü kimliği olmayan şemalardaki kök ve yerel JSON Pointer referanslarını gömülü kaynak şema konumuna bağlar. Vld'nin JSON değer birleşimi tanınır ve iki özyineleme referansı birleşimin kendi konumuna bağlanır. `$id` taşıyan kaynaklar kendi kapsamlarında kalır. Vld’nin demetleri 2020-12 `prefixItems` ve `items` biçiminde gömülür. Dönüşüm JSON Schema anahtarları altındaki şemalara uygulanır.

## Sonuçlar

Dizi ve nesne içeren dinamik form verisini kullanan OpenAPI araçları, tekrarlı yapıyı ilgili JSON değer tanımına kadar izleyebilir. Vld'nin iç içe JSON dışa aktarımı için gereken uyarlama sunucu adaptöründe kalır.

[OpenAPI 3.1.2](https://spec.openapis.org/oas/v3.1.2.html#schema-object), [JSON Schema 2020-12](https://json-schema.org/draft/2020-12/json-schema-core#section-8.2.3.1).
