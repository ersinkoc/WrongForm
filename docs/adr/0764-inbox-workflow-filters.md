# ADR 0764 — Yanıt kutusunda akış filtreleri

Durum: Kabul edildi

## Bağlam

Akış yöneticileri hangi yanıtların belirli bir adımda beklediğini ve hangi çalıştırmaların kapandığını yanıt kutusunda görmek istiyor.

## Karar

Yanıt listesi isteğe bağlı çalışma durumu ve akış/adım anahtarı kabul eder. İki ölçüt de aynı kuruluş ve formun aynı çalıştırmasına uygulanır. Bekleyen adım seçenekleri etkin token’lardan, adları çalıştırmanın sabit yayınından okunur. Parametreler ve seçenekler `workflows:manage` ister. Sayfalama imzası seçimi içerir.

## Sonuçlar

Akış filtreleri mevcut yanıt filtreleriyle birleşir. Bu seçim geçici liste filtresidir. Kayıtlı görünüm, dışa aktarma ve belge toplu işi bu ölçütleri henüz almaz.
