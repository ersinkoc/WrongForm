# ADR 0717 — Güncel yanıtın otomatik analiz sonuçları

Durum: Kabul edildi

## Bağlam

Yanıt ayrıntısı otomatik özet ve sınıflandırmayı, kullanıcı yeniden model çağırmadan gösterebilmelidir.

## Karar

Okuma rotası mevcut yanıt ETag’ini, kuruluş AI yetkisini ve çalışma alanı okuma yetkisini denetler. Yalnız güncel revizyonun son özetini ve sınıflandırmasını döndürür. Yanıt önbelleğe alınmaz ve model makbuzları gösterilmez.

## Sonuçlar

Analiz sekmesinde otomatik sonuç ve elle çalıştırılan önizleme ayrı kartlarda görünür. Yenile düğmesi arka plan işi sonrası sonucu getirir. Eski ETag ile açılan sekme güncel yanıtı yeniden yükler.
