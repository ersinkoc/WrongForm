# ADR 0440 — Yanıt dışa aktarma uçları

Durum: Kabul edildi

## Bağlam

Kullanıcı, yanıt listesinden çıktıyı ister ve uzun bir işin durumunu sayfaya döndüğünde okuyabilir. Dışa aktarılan dosya, hareket halindeki yetki ve saklama süresine tabidir.

## Karar

Form kapsamındaki POST, biçim, filtre, kolon, seçili yanıtlar, repeat ve dosya seçeneklerini doğrular. Güncel yayını ve üst yanıt numarasını sabitler. İş kaydı ve istek olayı tek işlemde yazılır ve `202` döner. `Idempotency-Key` aynı isteğin aynı kimliğini döndürür. GET listesi, isteyen kimliğin formdaki işlerini ve etkin biçimleri sayfalar. Durum ucu işlenen yanıt ve çıktı satırı sayısını bildirir.

İstek, durum ve indirme için aynı etkin kuruluşta `submissions:read` ile `submissions:export` gerekir. Dosya bağlantısı en fazla beş dakikadır. Birinci parti dosya ucu, imzayı, aynı isteyen kimliği, güncel form yetkisini ve yedi günlük dosya süresini yeniden kontrol eder. Genel dosya ucu export nesnelerini sunmaz. İndirme adı form slug'ı ve çıktı tarihini taşır.

## Sonuçlar

Bir yönetim oturumu ya da API anahtarı yalnız kendi işlerini açabilir. Yenilenen yetkiler, daha önce verilen dosya bağlantısına da uygulanır. OpenAPI, dosya gövdesini şemasız ikili içerik olarak bildirir. [OpenAPI 3.1.2](https://spec.openapis.org/oas/v3.1.2.html#working-with-binary-data)
