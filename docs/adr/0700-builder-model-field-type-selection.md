# ADR 0700 — Modelin alan tipini ayarlardan önce seçmesini sağla

Durum: Kabul edildi

## Bağlam

Türkçe uzun ve kısa metin isteminde model, biçime uyan bir form üretti. Ayar nesnesine önce gelen seçimler farklı alan tiplerini zorladı.

## Karar

Ollama üretim şeması yeni alan tipini diğer alan ayrıntılarından önce bildirir. Sunucu aynı değeri kanonik tür alanına dönüştürür. Model, etkin kataloğun istek dilindeki alan etiketlerini görür.

## Sonuçlar

Eklenti kataloğu tip ve sürüm için kaynak olarak kalır. Taslak doğrulaması ve kullanıcı incelemesi korunur.
