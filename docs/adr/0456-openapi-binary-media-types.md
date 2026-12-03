# ADR 0456 — OpenAPI belgesindeki ikili medya gövdesi

Durum: Kabul edildi

## Bağlam

Dışa aktarma uçları 200 ve 206 yanıtında gövdeyi `application/octet-stream` ile tanımlar. OpenAPI 3.1 bu temsil biçiminde medya şemasının eksik olmasına izin verir. [OpenAPI 3.1.2 §4.4.2](https://spec.openapis.org/oas/v3.1.2.html#working-with-binary-data).

## Karar

TypeScript üreticisi medya kaydında şemayı isteğe bağlı okur. Şeması belirtilmeyen `application/octet-stream` gövdesi tarayıcı ve Node Fetch taşımasındaki `Blob` tipini alır. Başka bir medya türünde şemasız gövde `unknown` olur.

## Sonuçlar

Canlı indirme uçları deklarasyona eklenir. Medya şemaları, HTTP başlıkları ve yerel referansların mevcut doğrulaması korunur.
