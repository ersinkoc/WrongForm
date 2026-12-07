# ADR 0606 — Veriye soru sorma değerlendirmesi

Durum: Kabul edildi

## Bağlam

Kayıtlı sorgu ve gerçek modelin sorgu kurma becerisi iki farklı ölçümdür. Form yanıtları veya erişim bilgileri değerlendirme dosyalarına girmemelidir.

## Karar

Türkçe ve İngilizce 60 soru sentetik yayın ve yanıt verisine bağlanır. Kayıtlı sağlayıcı normal HTTP akışına bir plan ve açıklama verir. Sonuçta satırlar, boyutlar ve sayısal hücreler beklenen örneklerle eşleştirilir. Model sınırında yalnız sentetik denetim değerleri aranır. Hassas örnek değerler, küçük grubun adı ve ham satır hiçbir model çağrısına ulaşmamalıdır.

## Sonuçlar

Kayıtlı mod PostgreSQL ve koruma kurallarının regresyonunu ölçer. Üretken model doğruluğu gerçek ve açıkça seçilen bir referans koşusu gerektirir. Model bir eşleşme skoru üretmediyse raporda ölçülmedi olarak döner.
