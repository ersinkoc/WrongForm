# ADR 0654 — AI kuralını WFX davranışıyla ölç

Durum: Kabul edildi

## Bağlam

Aynı koşul birden çok doğru WFX ifadesiyle yazılabilir. Sözdizimi tek başına kullanıcının tarifini karşılamaz.

## Karar

40 senaryo Türkçe ve İngilizce tariflerle toplam 80 vaka üretir. Alan kataloğu, kaynak istek ve doğrulanmış motor aynı üretim kural yolunu kullanır. Sağlayıcı önerisi her vaka için önceden belirlenmiş pozitif, negatif ve sınır değerlerinin tamamında beklenen sonucu vermelidir.

## Sonuçlar

Kayıtlı yanıtlar ölçüm düzenini denetler. Referans raporunda model kimliği, vaka sonuçları ve mevcut %90 eşiği yer alır.
