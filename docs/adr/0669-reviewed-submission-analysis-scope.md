# ADR 0669 — Yanıt analizini yayın ve revizyona bağla

Durum: Kabul edildi

## Bağlam

Manuel analiz formun son taslağını kullanmamalıdır. İşlem sürerken yanıt düzenlenebilir, çalışma alanı kapanabilir veya kullanıcının yetkisi kaldırılabilir.

## Karar

Sunucu mevcut kuruluşta AI kullanma ve ilgili çalışma alanında yanıt okuma yetkisini ister. Analizi yanıtın bağlı olduğu yayın, eklenti sürümleri ve istenen revizyonla hazırlar. Her harici üretim veya PDF raster çağrısı öncesi ve sonuç dönmeden önce aynı kapsam, yetki ve ek özeti yeniden doğrulanır.

## Sonuçlar

Değişen kapsam üretimi veya sonucu reddeder. Analiz hazırlayıcısı sonucu bellekte üretir. Kalıcı kayıt ve otomatik başlatma kendi yaşam döngüsü görevlerine bağlıdır.
