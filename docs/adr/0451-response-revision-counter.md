# ADR 0451 — Yanıtın kalıcı revizyon sayacı

Durum: Kabul edildi

## Bağlam

Zaman tabanlı bir revizyon, metadata aynı kaldığında yanıt değerinin değişmesini tek başına ayırt edemez. Değer düzenlemesi aynı yanıtı açan iki kullanıcının değişikliklerini korumalıdır.

## Karar

Yanıt tablosu 1 ile başlayan bir `revision` tutar. Mevcut PostgreSQL revizyon trigger'ı satır güncellendiğinde sayacı artırır. Ayrıntı ve metadata güncellemesinin `ETag` değeri yanıt kimliği ve bu sayaca bağlıdır. Metadata isteğinde etkili değişiklik yoksa güncelleme yapılmaz.

## Sonuçlar

Mevcut yanıtlar ilk revizyonlarını migration ile alır. Zaman bilgisi gösterim ve sıralama için kullanılmaya devam eder.
